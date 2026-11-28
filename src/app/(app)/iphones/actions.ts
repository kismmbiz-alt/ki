"use server";

import { revalidatePath } from "next/cache";
import { denyInSupport, requirePermission, type Ctx } from "@/lib/auth";
import { safe, str } from "@/lib/action";
import { toKop } from "@/lib/money";
import { prisma } from "@/lib/db";
import { hasSecret, seal, unseal } from "@/lib/crypto";
import { logAction } from "@/lib/domain/log";
import { parseTimes, readConfig, type Expense, type Extra, type MarkupTier } from "@/lib/iphones/config";
import { importManual, loadConfig, refreshSupplier } from "@/lib/iphones/domain";
import { channelOf, tgLogout, tgPassword, tgSendCode, tgSignIn } from "@/lib/iphones/telegram";

const t = (ctx: Ctx) => ({ db: ctx.db, companyId: ctx.company.id });
const log = (ctx: Ctx, text: string) => logAction(ctx.db, { companyId: ctx.company.id, userId: ctx.user.id, kind: "settings", text });
const refresh = () => revalidatePath("/iphones", "layout");

/** Руководитель; в режиме поддержки площадки поставщиков и вход в Telegram трогать нельзя. */
async function admin() {
  const ctx = await requirePermission("iphonesAdmin");
  if (ctx.support) throw new Error("В режиме поддержки поставщики и Telegram компании недоступны");
  return ctx;
}

const pct = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "0").replace(",", ".").replace(/\s/g, "") || "0");
  if (!Number.isFinite(n) || n < 0 || n > 500) throw new Error("Процент — число от 0 до 500");
  return Math.round(n * 100);
};
const kop = (v: FormDataEntryValue | null) => {
  const n = toKop(v || "0");
  if (n < 0) throw new Error("Суммы не могут быть отрицательными");
  return n;
};
const newId = () => Math.random().toString(36).slice(2, 10);

// ---------- наценка, расходы, плюшки ----------

export const saveConfigAction = safe(async (fd) => {
  const ctx = await admin();
  const old = await loadConfig(ctx.company.id);
  const rows = <T,>(prefix: string, make: (i: number) => T | null) => {
    const out: T[] = [];
    for (let i = 0; i < 50; i++) {
      if (!fd.has(`${prefix}.${i}.present`)) continue;
      if (str(fd, `${prefix}.${i}.del`) === "1") continue;
      const r = make(i);
      if (r) out.push(r);
    }
    return out;
  };
  const tiers = rows<MarkupTier>("tier", (i) =>
    [`from`, `pct`, `fixed`].every((k) => !str(fd, `tier.${i}.${k}`))
      ? null
      : { from: kop(fd.get(`tier.${i}.from`)), pct: pct(fd.get(`tier.${i}.pct`)), fixed: kop(fd.get(`tier.${i}.fixed`)) },
  );
  const expenses = rows<Expense>("exp", (i) => {
    const name = str(fd, `exp.${i}.name`);
    if (!name) return null;
    const kind = str(fd, `exp.${i}.kind`) === "percent" ? "percent" : "fixed";
    return { id: str(fd, `exp.${i}.id`) || newId(), name, kind, value: kind === "percent" ? pct(fd.get(`exp.${i}.value`)) : kop(fd.get(`exp.${i}.value`)) };
  });
  const extras = rows<Extra>("extra", (i) => {
    const name = str(fd, `extra.${i}.name`);
    if (!name) return null;
    return { id: str(fd, `extra.${i}.id`) || newId(), name, cost: kop(fd.get(`extra.${i}.cost`)), active: str(fd, `extra.${i}.active`) === "1" };
  });
  const roundTo = kop(fd.get("roundTo"));
  const cfg = readConfig({
    tiers,
    expenses,
    extras,
    minProfit: kop(fd.get("minProfit")),
    roundTo: roundTo || 100,
    refreshAt: parseTimes(str(fd, "refreshAt")),
    timeZone: old.timeZone,
  });
  if (str(fd, "refreshAt") && !cfg.refreshAt.length) throw new Error("Время обновления не понял. Напишите, например, 14:00");
  if (new Set(cfg.tiers.map((x) => x.from)).size !== cfg.tiers.length) throw new Error("Две строки наценки с одинаковой суммой «от»");
  await prisma.company.update({ where: { id: ctx.company.id }, data: { iphoneConfig: cfg } });
  const changed = JSON.stringify(old) !== JSON.stringify(cfg);
  if (changed) await log(ctx, "Новые iPhone: изменены наценка, расходы или плюшки");
  refresh();
  return "Сохранено. Цены для менеджеров пересчитаны.";
});

// ---------- поставщики ----------

export const createSupplierAction = safe(async (fd) => {
  const ctx = await admin();
  const url = str(fd, "url");
  if (url) channelOf(url);
  const n = await ctx.db.iphoneSupplier.count();
  const s = await ctx.db.iphoneSupplier.create({
    data: {
      companyId: ctx.company.id,
      alias: str(fd, "alias") || `Поставщик ${n + 1}`,
      name: str(fd, "name"),
      url,
      extraCost: kop(fd.get("extraCost")),
      sort: n,
      postIds: [],
    },
  });
  await log(ctx, `Новые iPhone: добавлен «${s.alias}»`);
  refresh();
  if (!url) return `«${s.alias}» добавлен. Вставьте его прайс в поле «Прайс вручную».`;
  const r = await refreshSupplier(t(ctx), s.id, { scan: true });
  return r.error ? `«${s.alias}» добавлен, но прайс не загрузился: ${r.error}` : `«${s.alias}» добавлен. Загружено позиций: ${r.found}`;
});

export const updateSupplierAction = safe(async (fd) => {
  const ctx = await admin();
  const id = str(fd, "id");
  const url = str(fd, "url");
  if (url) channelOf(url);
  const old = await ctx.db.iphoneSupplier.findUniqueOrThrow({ where: { id } });
  await ctx.db.iphoneSupplier.update({
    where: { id },
    data: {
      alias: str(fd, "alias") || old.alias,
      name: str(fd, "name"),
      url,
      extraCost: kop(fd.get("extraCost")),
      isActive: str(fd, "isActive") === "1",
      sort: Number(str(fd, "sort")) || 0,
      ...(url !== old.url ? { postIds: [], lastHash: "" } : {}),
    },
  });
  refresh();
  return "Сохранено";
});

export const refreshSupplierAction = safe(async (fd) => {
  const ctx = await admin();
  const r = await refreshSupplier(t(ctx), str(fd, "id"), { scan: str(fd, "scan") === "1" });
  refresh();
  if (r.error) throw new Error(r.error);
  return `Прайс обновлён. Позиций: ${r.found}`;
});

export const manualPriceAction = safe(async (fd) => {
  const ctx = await admin();
  const r = await importManual(t(ctx), str(fd, "id"), String(fd.get("text") ?? ""));
  refresh();
  return `Загружено позиций: ${r.found}${r.skipped ? `. Не разобрано строк: ${r.skipped} — они ниже, проверьте` : ""}`;
});

export const deleteSupplierAction = safe(async (fd) => {
  const ctx = await admin();
  const s = await ctx.db.iphoneSupplier.delete({ where: { id: str(fd, "id") } });
  await log(ctx, `Новые iPhone: удалён «${s.alias}»`);
  refresh();
  return `«${s.alias}» удалён вместе с прайсом`;
});

// ---------- аккаунт Telegram ----------

export const tgStartAction = safe(async (fd) => {
  const ctx = await admin();
  denyInSupport(ctx);
  if (!hasSecret()) throw new Error("Сначала обновите сервер: команда обновления создаст ключ шифрования (APP_SECRET).");
  const apiId = Number(str(fd, "apiId"));
  const apiHash = str(fd, "apiHash").toLowerCase();
  const phone = str(fd, "phone").replace(/[^\d+]/g, "");
  if (!Number.isInteger(apiId) || apiId <= 0) throw new Error("api_id — это число, например 12345678");
  if (!/^[0-9a-f]{32}$/.test(apiHash)) throw new Error("api_hash — 32 символа из цифр и латинских букв a–f");
  if (!/^\+?\d{10,15}$/.test(phone)) throw new Error("Номер телефона в формате +79991234567");
  const r = await tgSendCode(apiId, apiHash, phone.startsWith("+") ? phone : `+${phone}`);
  const data = { apiId, apiHash: seal(apiHash), phone, session: seal(r.session), codeHash: r.codeHash, status: "CODE", userName: "", lastError: null };
  await ctx.db.tgAccount.upsert({ where: { companyId: ctx.company.id }, create: { ...data, companyId: ctx.company.id }, update: data });
  refresh();
  return r.viaApp ? "Код отправлен в приложение Telegram на этом номере" : "Код отправлен по SMS";
});

async function account(ctx: Ctx) {
  const acc = await ctx.db.tgAccount.findUnique({ where: { companyId: ctx.company.id } });
  if (!acc) throw new Error("Сначала введите api_id, api_hash и номер");
  return { acc, creds: { apiId: acc.apiId, apiHash: unseal(acc.apiHash), session: acc.session ? unseal(acc.session) : "" } };
}

export const tgCodeAction = safe(async (fd) => {
  const ctx = await admin();
  denyInSupport(ctx);
  const { acc, creds } = await account(ctx);
  if (acc.status !== "CODE") throw new Error("Сначала нажмите «Получить код»");
  const code = str(fd, "code").replace(/\D/g, "");
  if (code.length < 4) throw new Error("Введите код из Telegram");
  const r = await tgSignIn(creds, acc.phone.startsWith("+") ? acc.phone : `+${acc.phone}`, acc.codeHash, code);
  await ctx.db.tgAccount.update({
    where: { companyId: ctx.company.id },
    data: { session: seal(r.session), status: r.needPassword ? "PASSWORD" : "READY", codeHash: "", userName: r.userName, lastError: null },
  });
  if (!r.needPassword) await afterLogin(ctx);
  refresh();
  return r.needPassword ? "Код принят. На аккаунте стоит облачный пароль — введите его." : "Готово! Аккаунт подключён, прайсы будут обновляться сами.";
});

export const tgPasswordAction = safe(async (fd) => {
  const ctx = await admin();
  denyInSupport(ctx);
  const { acc, creds } = await account(ctx);
  if (acc.status !== "PASSWORD") throw new Error("Пароль сейчас не нужен");
  const r = await tgPassword(creds, String(fd.get("password") ?? ""));
  await ctx.db.tgAccount.update({ where: { companyId: ctx.company.id }, data: { session: seal(r.session), status: "READY", userName: r.userName, lastError: null } });
  await afterLogin(ctx);
  refresh();
  return "Готово! Аккаунт подключён, прайсы будут обновляться сами.";
});

/** После входа сразу ищем посты с прайсом у всех поставщиков с каналом. */
async function afterLogin(ctx: Ctx) {
  await log(ctx, "Новые iPhone: подключён аккаунт Telegram");
  await ctx.db.iphoneSupplier.updateMany({ where: { url: { not: "" } }, data: { postIds: [], lastCheckedAt: null } });
}

export const tgLogoutAction = safe(async () => {
  const ctx = await admin();
  denyInSupport(ctx);
  const acc = await ctx.db.tgAccount.findUnique({ where: { companyId: ctx.company.id } });
  if (acc?.session && acc.status === "READY") await tgLogout({ apiId: acc.apiId, apiHash: unseal(acc.apiHash), session: unseal(acc.session) });
  await ctx.db.tgAccount.deleteMany({});
  await log(ctx, "Новые iPhone: аккаунт Telegram отключён");
  refresh();
  return "Аккаунт отключён, ключи и вход удалены из CRM";
});
