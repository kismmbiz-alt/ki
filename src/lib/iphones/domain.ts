import { createHash } from "node:crypto";
import type { IphoneSupplier } from "@prisma/client";
import { prisma, tenant, type Tenant } from "../db";
import { unseal } from "../crypto";
import { parseIphonePrice, type ParsedIphone } from "./parse";
import { calcPrice, extrasFitCount, lastScheduled, readConfig, type IphoneConfig } from "./config";
import { accountPosts, channelOf, tgError, webPosts, withClient, type TgPost } from "./telegram";

/** Как часто перечитывать прайс поставщика. */
export const REFRESH_EVERY_MIN = 5;
/** Пост считается прайсом iPhone, если в нём нашлось хотя бы столько моделей. */
const MIN_ITEMS = 3;
/** Через сколько часов без обновления менеджер видит предупреждение. */
export const STALE_HOURS = 26;

export async function loadConfig(companyId: string): Promise<IphoneConfig> {
  const c = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { iphoneConfig: true } });
  return readConfig(c.iphoneConfig);
}

/** Аккаунт Telegram компании, если вход завершён. */
async function readyAccount(t: Tenant) {
  const acc = await t.db.tgAccount.findFirst({ where: { status: "READY" } });
  if (!acc || !acc.session) return null;
  return { apiId: acc.apiId, apiHash: unseal(acc.apiHash), session: unseal(acc.session) };
}

async function fetchPosts(t: Tenant, s: Pick<IphoneSupplier, "url" | "postIds">, all: boolean): Promise<{ posts: TgPost[]; via: "account" | "web" }> {
  const channel = channelOf(s.url);
  const creds = await readyAccount(t);
  if (creds) {
    try {
      const posts = await withClient(creds, (c) => accountPosts(c, channel, { all, ids: s.postIds }));
      return { posts, via: "account" };
    } catch (e) {
      const msg = tgError(e instanceof Error ? e.message : String(e));
      if (/сброшен/.test(msg)) await t.db.tgAccount.updateMany({ data: { status: "ERROR", lastError: msg } });
      throw new Error(msg);
    }
  }
  try {
    return { posts: await webPosts(channel, { all, ids: s.postIds }), via: "web" };
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") throw new Error("Telegram не ответил за 20 секунд, попробуем позже");
    if (e instanceof TypeError) throw new Error("Нет связи с t.me с этого сервера");
    throw e;
  }
}

/** Сохраняет новый прайс поставщика целиком (старые строки заменяются). */
async function savePrices(t: Tenant, supplierId: string, items: ParsedIphone[], skipped: string[], extra: { postIds?: number[] } = {}) {
  const hash = createHash("sha1").update(JSON.stringify(items)).digest("hex");
  await t.db.$transaction(async (tx) => {
    const s = await tx.iphoneSupplier.findUniqueOrThrow({ where: { id: supplierId } });
    const changed = s.lastHash !== hash;
    if (changed) {
      await tx.iphonePrice.deleteMany({ where: { supplierId } });
      await tx.iphonePrice.createMany({ data: items.map((it) => ({ ...it, supplierId, companyId: t.companyId })) });
    }
    await tx.iphoneSupplier.update({
      where: { id: supplierId },
      data: {
        lastCheckedAt: new Date(),
        lastError: null,
        lastUpdatedAt: new Date(),
        lastFound: items.length,
        lastSkipped: skipped.slice(0, 60).join("\n"),
        lastHash: hash,
        ...(extra.postIds ? { postIds: extra.postIds } : {}),
      },
    });
  });
  return items.length;
}

/**
 * Перечитывает прайс из Telegram. Если посты с прайсом ещё не найдены (или scan) — просматривает весь канал.
 * Если в канале ничего не нашлось, старый прайс остаётся, а у поставщика пишется ошибка.
 */
export async function refreshSupplier(t: Tenant, supplierId: string, opts: { scan?: boolean } = {}) {
  const s = await t.db.iphoneSupplier.findUniqueOrThrow({ where: { id: supplierId } });
  if (!s.url) throw new Error("У поставщика нет ссылки на канал — прайс вставляется вручную");
  try {
    const scan = opts.scan || s.postIds.length === 0;
    let { posts } = await fetchPosts(t, s, scan);
    let found = pickPricePosts(posts);
    if (!found.ids.length && !scan) {
      // прайс переехал в другой пост — ищем по всему каналу
      ({ posts } = await fetchPosts(t, { ...s, postIds: [] }, true));
      found = pickPricePosts(posts);
    }
    if (!found.ids.length) {
      const acc = await t.db.tgAccount.findFirst({ where: { status: "READY" }, select: { id: true } });
      throw new Error(
        acc
          ? "В канале не нашлось поста с ценами iPhone. Проверьте, что аккаунт подписан на канал, или вставьте прайс вручную."
          : "В открытой веб-версии канала нет поста с ценами iPhone. Подключите аккаунт Telegram (вкладка «Telegram») или вставьте прайс вручную.",
      );
    }
    const n = await savePrices(t, s.id, found.items, found.skipped, { postIds: found.ids });
    return { found: n, error: null as string | null };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await t.db.iphoneSupplier.update({ where: { id: s.id }, data: { lastCheckedAt: new Date(), lastError: msg } });
    return { found: 0, error: msg };
  }
}

/** Из постов канала выбирает те, где есть прайс iPhone, и склеивает их в один прайс. */
export function pickPricePosts(posts: TgPost[]) {
  const ids: number[] = [];
  let items: ParsedIphone[] = [];
  const skipped: string[] = [];
  // свежие посты важнее: одинаковая строка из нового поста заменяет старую
  const seen = new Set<string>();
  for (const p of [...posts].sort((a, b) => b.id - a.id)) {
    const r = parseIphonePrice(p.text);
    if (r.items.length < MIN_ITEMS) continue;
    ids.push(p.id);
    for (const it of r.items) {
      const k = `${it.model}|${it.memory}|${it.color.toLowerCase()}|${it.region}|${it.note}`;
      if (seen.has(k)) continue;
      seen.add(k);
      items.push(it);
    }
    skipped.push(...r.skipped);
  }
  items = items.sort((a, b) => a.sortKey - b.sortKey || a.color.localeCompare(b.color) || a.cost - b.cost);
  return { ids: ids.sort((a, b) => a - b), items, skipped };
}

/** Прайс, вставленный руководителем вручную (скопированный из Telegram пост). */
export async function importManual(t: Tenant, supplierId: string, text: string) {
  const r = parseIphonePrice(text);
  if (!r.items.length) throw new Error("Не нашли в тексте ни одной строки с iPhone и ценой. Скопируйте пост целиком.");
  return { found: await savePrices(t, supplierId, r.items, r.skipped), skipped: r.skipped.length };
}

/** Проход по всем компаниям: поставщики с каналом, которых давно не проверяли. */
export async function refreshDueIphones(limit = 10) {
  const due = new Date(Date.now() - REFRESH_EVERY_MIN * 60_000);
  const list = await prisma.iphoneSupplier.findMany({
    where: { isActive: true, url: { not: "" }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: due } }] },
    orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
    include: { company: { select: { iphoneConfig: true } } },
    take: 200,
  });
  let done = 0;
  for (const s of list) {
    if (done >= limit) break;
    // по расписанию руководителя (например, каждый день в 14:00): ждём, пока наступит время
    const slot = lastScheduled(readConfig(s.company.iphoneConfig));
    if (slot && s.lastCheckedAt && s.lastCheckedAt >= slot && !s.lastError) continue; // после ошибки пробуем снова через 5 мин
    const claim = await prisma.iphoneSupplier.updateMany({ where: { id: s.id, lastCheckedAt: s.lastCheckedAt }, data: { lastCheckedAt: new Date() } });
    if (claim.count !== 1) continue;
    done++;
    await refreshSupplier(tenant(s.companyId), s.id);
    await new Promise((r) => setTimeout(r, 1500));
  }
  return done;
}

/** Текст «когда обновляется прайс» для экранов. */
export function scheduleText(cfg: IphoneConfig) {
  return cfg.refreshAt.length ? `каждый день в ${cfg.refreshAt.join(", ")}` : `каждые ${REFRESH_EVERY_MIN} мин`;
}

// ---------- что видит менеджер ----------

/** Строка прайса для менеджера: только псевдоним поставщика и цена клиенту, без закупки и источника. */
export type ManagerRow = {
  id: string;
  model: string;
  memory: string;
  color: string;
  region: string;
  note: string; // актив, ASIS, CPO… — не новый
  supplier: string; // псевдоним
  price: number;
  extrasFit: number;
};

/** Строка для руководителя: плюс закупка, расходы и прибыль. */
export type AdminRow = ManagerRow & { cost: number; full: number; profit: number };

/**
 * Прайс для экрана «Новые iPhone».
 * supplierId — конкретный поставщик или "best" (лучшая цена среди всех по каждой позиции).
 * Без права iphonesAdmin в ответе нет ни закупки, ни настоящего названия, ни ссылки.
 */
export async function priceList(t: Tenant, opts: { supplierId: string | "best"; q?: string; admin: boolean }) {
  const cfg = await loadConfig(t.companyId);
  const suppliers = await t.db.iphoneSupplier.findMany({
    where: { isActive: true },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
    select: { id: true, alias: true, extraCost: true, lastUpdatedAt: true, lastFound: true },
  });
  const ids = opts.supplierId === "best" ? suppliers.map((s) => s.id) : suppliers.filter((s) => s.id === opts.supplierId).map((s) => s.id);
  const norm = (x: string) =>
    x
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/(\d)\s*(гб|gb|g)(?![\p{L}])/gu, "$1")
      .replace(/(\d)\s*(тб|tb|т)(?![\p{L}])/gu, "$1tb")
      .replace(/айфон|iphone/g, "");
  const words = norm(opts.q ?? "").split(/\s+/).filter(Boolean);
  const prices = await t.db.iphonePrice.findMany({ where: { supplierId: { in: ids } }, orderBy: [{ sortKey: "asc" }, { color: "asc" }] });
  const sup = new Map(suppliers.map((s) => [s.id, s]));
  let rows: AdminRow[] = prices
    .filter((p) => {
      const hay = norm(`${p.model} ${p.memory} ${p.color} ${p.region} ${p.note}`).split(/\s+/);
      // «17» не должно находить «1 ТБ»: модель/память сравниваем целым словом, цвет — по началу слова
      return words.every((w) => hay.some((h) => (/^\d/.test(w) ? h === w : h.startsWith(w))));
    })
    .map((p) => {
      const s = sup.get(p.supplierId)!;
      const c = calcPrice(cfg, p.cost, s.extraCost);
      return {
        id: p.id,
        model: p.model,
        memory: p.memory,
        color: p.color,
        region: p.region,
        note: p.note,
        supplier: s.alias,
        price: c.price,
        extrasFit: extrasFitCount(cfg, c.budget),
        cost: p.cost,
        full: c.full,
        profit: c.profit,
        sortKey: p.sortKey,
      } as AdminRow & { sortKey: number };
    });
  if (opts.supplierId === "best") {
    const best = new Map<string, AdminRow>();
    for (const r of rows) {
      const k = `${r.model}|${r.memory}|${r.color.toLowerCase()}|${r.note}`;
      const cur = best.get(k);
      if (!cur || r.price < cur.price) best.set(k, r);
    }
    rows = rows.filter((r) => best.get(`${r.model}|${r.memory}|${r.color.toLowerCase()}|${r.note}`) === r);
  }
  const strip = (r: AdminRow): ManagerRow => ({
    id: r.id,
    model: r.model,
    memory: r.memory,
    color: r.color,
    region: r.region,
    note: r.note,
    supplier: r.supplier,
    price: r.price,
    extrasFit: r.extrasFit,
  });
  const updated = suppliers.filter((s) => ids.includes(s.id)).map((s) => s.lastUpdatedAt?.getTime() ?? 0);
  return {
    suppliers: suppliers.map((s) => ({ id: s.id, alias: s.alias })),
    rows: opts.admin ? rows : rows.map(strip),
    updatedAt: updated.length ? new Date(Math.min(...updated)) : null,
    cfg,
  };
}

/** Одна позиция для подбора плюшек. Менеджер получает только цену; бюджет на плюшки остаётся на сервере. */
export async function priceItem(t: Tenant, id: string) {
  const p = await t.db.iphonePrice.findFirst({ where: { id }, include: { supplier: { select: { alias: true, extraCost: true, isActive: true } } } });
  if (!p || !p.supplier.isActive) return null;
  const cfg = await loadConfig(t.companyId);
  return { item: p, calc: calcPrice(cfg, p.cost, p.supplier.extraCost), cfg };
}
