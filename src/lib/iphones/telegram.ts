import { parse } from "node-html-parser";
import { parseTelegramUrl } from "../collectors/telegram";

/**
 * Чтение постов канала поставщика двумя способами:
 *  1) открытая веб-версия t.me/s/<канал> — без аккаунта, но часть постов Telegram там не показывает;
 *  2) аккаунт Telegram компании (MTProto) — видит всё, что видит подписчик канала.
 * Поставщики обычно не публикуют прайс заново, а каждый день правят старый пост,
 * поэтому мы запоминаем номера постов с прайсом и перечитываем именно их.
 */

export type TgPost = { id: number; text: string };

export const channelOf = (url: string) => parseTelegramUrl(url);

const UA = { "User-Agent": "Mozilla/5.0 (compatible; crm-prices/1.0)", "Accept-Language": "ru" };

function postsFromHtml(html: string): TgPost[] {
  const root = parse(html);
  const out: TgPost[] = [];
  for (const m of root.querySelectorAll(".tgme_widget_message[data-post]")) {
    const id = Number(m.getAttribute("data-post")?.split("/").pop());
    const el = m.querySelector(".tgme_widget_message_text");
    if (!id || !el) continue;
    const text = parse(el.innerHTML.replace(/<br\s*\/?>/gi, "\n")).textContent.replace(/&nbsp;/g, " ");
    out.push({ id, text });
  }
  return out;
}

async function get(url: string) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20_000), redirect: "manual" });
  if (res.status >= 300 && res.status < 400) throw new Error("Канал не найден или он закрытый");
  if (!res.ok) throw new Error(`Telegram ответил ошибкой ${res.status}`);
  return res.text();
}

/** Веб-версия: последние посты и (если надо) вся лента страницами по 20. */
export async function webPosts(channel: string, opts: { all?: boolean; ids?: number[] } = {}): Promise<TgPost[]> {
  const byId = new Map<number, TgPost>();
  let before: number | null = null;
  for (let page = 0; page < (opts.all ? 400 : 1); page++) {
    const html = await get(`https://t.me/s/${channel}${before ? `?before=${before}` : ""}`);
    const posts = postsFromHtml(html);
    if (!posts.length) break;
    for (const p of posts) byId.set(p.id, p);
    const min = Math.min(...posts.map((p) => p.id));
    if (before !== null && min >= before) break;
    before = min;
    if (opts.all) await new Promise((r) => setTimeout(r, 400));
  }
  for (const id of opts.ids ?? []) {
    if (byId.has(id)) continue;
    const html = await get(`https://t.me/${channel}/${id}?embed=1&mode=tme`);
    const p = postsFromHtml(html)[0];
    if (p) byId.set(id, { ...p, id });
  }
  return [...byId.values()];
}

// ---------- аккаунт Telegram (MTProto, библиотека GramJS) ----------

export type TgCreds = { apiId: number; apiHash: string; session: string };

async function lib() {
  const [{ TelegramClient, Api }, { StringSession }] = await Promise.all([import("telegram"), import("telegram/sessions")]);
  return { TelegramClient, Api, StringSession };
}

export async function tgClient(c: TgCreds) {
  const { TelegramClient, StringSession } = await lib();
  const client = new TelegramClient(new StringSession(c.session), c.apiId, c.apiHash, {
    connectionRetries: 2,
    floodSleepThreshold: 120,
    deviceModel: "CRM",
    appVersion: "1.0",
  });
  client.setLogLevel("error" as never);
  await client.connect();
  return client;
}

type Client = Awaited<ReturnType<typeof tgClient>>;

export async function withClient<T>(c: TgCreds, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = await tgClient(c);
  try {
    return await fn(client);
  } finally {
    await client.disconnect().catch(() => {});
    await client.destroy().catch(() => {});
  }
}

/** Посты канала через аккаунт: заданные номера + последние, а при all — вся история. */
export async function accountPosts(client: Client, channel: string, opts: { all?: boolean; ids?: number[] } = {}): Promise<TgPost[]> {
  const out = new Map<number, TgPost>();
  const add = (m: { id: number; message?: string } | undefined) => {
    if (m && typeof m.message === "string" && m.message) out.set(m.id, { id: m.id, text: m.message });
  };
  if (opts.all) {
    for await (const m of client.iterMessages(channel, { limit: 20000, waitTime: 1 })) add(m as never);
  } else {
    for (const m of await client.getMessages(channel, { limit: 30 })) add(m as never);
    if (opts.ids?.length) for (const m of await client.getMessages(channel, { ids: opts.ids })) add(m as never);
  }
  return [...out.values()];
}

/** Шаг 1 входа: Telegram присылает код в приложение или по SMS. */
export async function tgSendCode(apiId: number, apiHash: string, phone: string) {
  return withClient({ apiId, apiHash, session: "" }, async (client) => {
    const r = await client.sendCode({ apiId, apiHash }, phone);
    return { codeHash: r.phoneCodeHash, viaApp: r.isCodeViaApp, session: String(client.session.save()) };
  });
}

/** Шаг 2: код. Возвращает needPassword, если на аккаунте облачный пароль. */
export async function tgSignIn(c: TgCreds, phone: string, codeHash: string, code: string) {
  const { Api } = await lib();
  return withClient(c, async (client) => {
    try {
      const r = await client.invoke(new Api.auth.SignIn({ phoneNumber: phone, phoneCodeHash: codeHash, phoneCode: code }));
      if (r instanceof Api.auth.AuthorizationSignUpRequired) throw new Error("На этот номер нет аккаунта Telegram. Сначала зарегистрируйтесь в приложении.");
      const u = (r as { user?: { firstName?: string; username?: string } }).user;
      return { needPassword: false, session: String(client.session.save()), userName: u?.username ? `@${u.username}` : (u?.firstName ?? "") };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("SESSION_PASSWORD_NEEDED")) return { needPassword: true, session: String(client.session.save()), userName: "" };
      throw new Error(tgError(msg));
    }
  });
}

/** Шаг 3 (если нужен): облачный пароль. Сам пароль нигде не сохраняется. */
export async function tgPassword(c: TgCreds, password: string) {
  const { Api } = await lib();
  const { computeCheck } = await import("telegram/Password");
  return withClient(c, async (client) => {
    try {
      const pwd = await client.invoke(new Api.account.GetPassword());
      const r = await client.invoke(new Api.auth.CheckPassword({ password: await computeCheck(pwd, password) }));
      const u = (r as { user?: { firstName?: string; username?: string } }).user;
      return { session: String(client.session.save()), userName: u?.username ? `@${u.username}` : (u?.firstName ?? "") };
    } catch (e) {
      throw new Error(tgError(e instanceof Error ? e.message : String(e)));
    }
  });
}

export async function tgLogout(c: TgCreds) {
  const { Api } = await lib();
  await withClient(c, (client) => client.invoke(new Api.auth.LogOut())).catch(() => {});
}

/** Понятный текст вместо кодов ошибок Telegram. */
export function tgError(msg: string) {
  if (/PHONE_CODE_INVALID/.test(msg)) return "Неверный код. Проверьте и введите ещё раз.";
  if (/PHONE_CODE_EXPIRED/.test(msg)) return "Код устарел. Нажмите «Получить код» ещё раз.";
  if (/PASSWORD_HASH_INVALID/.test(msg)) return "Неверный облачный пароль Telegram.";
  if (/PHONE_NUMBER_INVALID/.test(msg)) return "Неверный номер телефона. Формат: +79991234567.";
  if (/API_ID_INVALID|API_ID_PUBLISHED_FLOOD/.test(msg)) return "Telegram не принял api_id / api_hash. Проверьте их на my.telegram.org.";
  if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/.test(msg)) return "Вход в Telegram сброшен (сессию завершили в приложении). Войдите заново.";
  if (/CHANNEL_PRIVATE|CHANNEL_INVALID|USERNAME_NOT_OCCUPIED|USERNAME_INVALID|No user has/.test(msg)) return "Канал не найден или аккаунт на него не подписан.";
  const flood = /FLOOD_WAIT_(\d+)|A wait of (\d+) seconds/.exec(msg);
  if (flood) return `Telegram просит подождать ${Math.ceil(Number(flood[1] ?? flood[2]) / 60)} мин.`;
  return msg.length > 200 ? "Ошибка Telegram" : msg;
}
