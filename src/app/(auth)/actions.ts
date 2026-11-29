"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { LEGAL_VERSION } from "@/lib/legal/docs";
import { prisma } from "@/lib/db";
import { createSession, destroySession, getPendingSession, markTwoFactorOk, verifyPassword, verifyTotp } from "@/lib/auth";
import { createCompany } from "@/lib/domain/company";
import { safe, str } from "@/lib/action";
import { markInviteUsed, validInvite } from "@/lib/platform/invites";
import { isPlatformAdmin } from "@/lib/platform/admin";
import { setApproval } from "@/lib/platform/approval";
import { clientIp, fail, reset, tooMany } from "@/lib/rate-limit";

const WAIT = "Слишком много неудачных попыток. Подождите 15 минут и попробуйте снова.";

export const login = safe(async (fd) => {
  const email = str(fd, "email").toLowerCase();
  const ip = clientIp(await headers());
  // подбор пароля: 8 ошибок на один email или 30 с одного адреса за 15 минут
  if (tooMany(`login:${email}`, 8, 15) || tooMany(`login-ip:${ip}`, 30, 15)) throw new Error(WAIT);
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive || !(await verifyPassword(str(fd, "password"), user.passwordHash))) {
    fail(`login:${email}`);
    fail(`login-ip:${ip}`);
    throw new Error("Неверный email или пароль");
  }
  reset(`login:${email}`);
  const company = await prisma.company.findUnique({ where: { id: user.companyId }, select: { blockedAt: true } });
  if (company?.blockedAt) throw new Error("Доступ к мастерской приостановлен. Свяжитесь с поддержкой ТехноСкупки.");
  await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });
  await createSession(user.id, !user.totpEnabled);
  redirect(user.totpEnabled ? "/login/2fa" : "/dashboard");
});

export const verify2fa = safe(async (fd) => {
  const s = await getPendingSession();
  if (!s) redirect("/login");
  const key = `2fa:${s.user.id}`;
  if (tooMany(key, 6, 15)) throw new Error(WAIT);
  if (!s.user.totpSecret || !verifyTotp(s.user.totpSecret, str(fd, "code"))) {
    fail(key);
    throw new Error("Неверный код");
  }
  reset(key);
  await markTwoFactorOk(s.id);
  redirect("/dashboard");
});

export const register = safe(async (fd) => {
  // Регистрация по одноразовой ссылке из панели «Платформа» — без кода.
  // Иначе, если на сервере задан REGISTRATION_CODE, нужен этот код.
  const invite = await validInvite(str(fd, "invite"));
  if (str(fd, "invite") && !invite) throw new Error("Ссылка-приглашение уже использована или устарела. Попросите новую.");
  const code = process.env.REGISTRATION_CODE;
  const ip = clientIp(await headers());
  if (tooMany(`reg:${ip}`, 10, 60)) throw new Error(WAIT);
  if (!invite && code && str(fd, "inviteCode") !== code && str(fd, "code") !== code) {
    fail(`reg:${ip}`);
    throw new Error("Неверный код приглашения");
  }
  if (str(fd, "password") !== str(fd, "password2")) throw new Error("Пароли не совпадают");
  if (str(fd, "acceptTerms") !== "1" || str(fd, "acceptConsent") !== "1")
    throw new Error("Чтобы зарегистрироваться, примите соглашение и дайте согласие на обработку персональных данных");
  const { owner } = await createCompany({
    companyName: str(fd, "companyName"),
    ownerName: str(fd, "ownerName"),
    email: str(fd, "email"),
    password: str(fd, "password"),
    phone: str(fd, "phone"),
    locationName: str(fd, "locationName"),
  });
  if (invite) await markInviteUsed(invite.id, owner.companyId);
  // фиксируем согласие: версия документов, время, адрес и браузер
  const h = await headers();
  await prisma.consentLog.create({
    data: {
      userId: owner.id,
      companyId: owner.companyId,
      version: LEGAL_VERSION,
      docs: ["terms", "dpa", "consent", "privacy"],
      ip: (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0].trim() || null,
      userAgent: h.get("user-agent")?.slice(0, 300) ?? null,
    },
  });
  // новая мастерская ждёт подтверждения главного администратора (кроме самой первой — владельца платформы)
  const admin = await isPlatformAdmin(owner);
  if (!admin) await setApproval(owner.companyId, "PENDING");
  await createSession(owner.id, true);
  redirect(admin ? "/dashboard" : "/pending");
});

export async function logout() {
  await destroySession();
  redirect("/login");
}
