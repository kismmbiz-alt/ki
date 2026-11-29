import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Шифрование секретов в базе (сессия Telegram, ключи).
 * Ключ — APP_SECRET из /opt/crm/.env (создаётся deploy/update.sh). В копиях базы его нет,
 * поэтому украденный бэкап без файла .env бесполезен.
 */
function key() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) throw new Error("На сервере не задан APP_SECRET. Запустите обновление сервера (deploy/update.sh) — он создаст ключ сам.");
  return createHash("sha256").update(s).digest();
}

export const hasSecret = () => !!process.env.APP_SECRET && process.env.APP_SECRET.length >= 32;

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${body.toString("base64")}`;
}

export function unseal(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(":");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Секрет повреждён");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}
