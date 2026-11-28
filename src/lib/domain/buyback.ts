import type { ListingSourceKind, PayMethod } from "@prisma/client";
import { prisma, type Tenant, type Tx } from "../db";
import { moveStockTx } from "./stock";
import { resolveCashbox, resolveWarehouse } from "./places";
import { logAction } from "./log";
import { extractPrice, makeTitle, matchesQuery, type FoundPost } from "../collectors/text";
import { parseDevice } from "../market/device";

/** Поля объявления, которые CRM понимает из текста: модель, память, АКБ, комплект, дефекты, замены. */
export function deviceFields(title: string, text: string) {
  const d = parseDevice(`${title}\n${text}`);
  return { ...d, parsedAt: new Date() };
}

export const SOURCE_KIND_LABEL: Record<ListingSourceKind, string> = {
  VK: "ВКонтакте",
  TELEGRAM: "Telegram",
  AVITO: "Авито",
  YOULA: "Юла",
};
/** Какие источники уже умеем читать. Юла — позже. Авито работает через прокси (AVITO_PROXY). */
export const SUPPORTED_KINDS: ListingSourceKind[] = ["VK", "TELEGRAM", "AVITO"];

export const LISTING_STATUS_LABEL = { NEW: "Новое", IN_WORK: "В работе", BOUGHT: "Выкуплено", REJECTED: "Отказ" } as const;

/** Объявления старше этого срока (кроме взятых в работу и выкупленных) удаляются. */
export const KEEP_DAYS = 30;
/** При первой проверке источника берём посты не старше этого срока, чтобы не завалить ленту старьём. */
export const FRESH_DAYS = 3;

type Actor = { userId: string; isAdmin: boolean };

/** Сохраняет найденные посты источника в ленту. Возвращает, сколько новых добавлено. */
export async function ingestPosts(
  { db, companyId }: Tenant,
  source: { id: string; keywords: string; stopWords: string },
  posts: FoundPost[],
  now = new Date(),
) {
  const fresh = now.getTime() - FRESH_DAYS * 864e5;
  const rows = posts
    .filter((p) => !p.postedAt || p.postedAt.getTime() >= fresh)
    .filter((p) => matchesQuery(p.text, source.keywords, source.stopWords))
    .map((p) => ({
      companyId,
      sourceId: source.id,
      url: p.url,
      title: p.title || makeTitle(p.text),
      text: p.text.slice(0, 5000),
      price: p.price ?? extractPrice(p.text),
      photoUrl: p.photoUrl,
      postedAt: p.postedAt,
      ...deviceFields(p.title ?? "", p.text),
    }));
  if (!rows.length) return 0;
  const res = await db.listing.createMany({ data: rows, skipDuplicates: true });
  return res.count;
}

/** Объявление, найденное сотрудником самостоятельно. */
export async function addManualListing(
  { db, companyId }: Tenant,
  l: { url: string; title?: string; text?: string; price?: number | null; userId: string; take?: boolean },
) {
  const url = l.url.trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("Вставьте ссылку на объявление (начинается с http)");
  const exists = await db.listing.findFirst({ where: { url } });
  if (exists) throw new Error("Это объявление уже есть в ленте");
  const text = l.text?.trim() ?? "";
  const title = l.title?.trim() || makeTitle(text || url);
  return db.listing.create({
    data: {
      companyId,
      url,
      title,
      ...deviceFields(title, text),
      text,
      price: l.price ?? (text ? extractPrice(text) : null),
      ...(l.take ? { status: "IN_WORK" as const, assigneeId: l.userId, takenAt: new Date() } : {}),
    },
  });
}

/** «Беру в работу». Взять можно только свободное объявление — двое не будут звонить одному продавцу. */
export async function takeListing({ db }: Tenant, id: string, userId: string) {
  const res = await db.listing.updateMany({
    where: { id, status: "NEW" },
    data: { status: "IN_WORK", assigneeId: userId, takenAt: new Date() },
  });
  if (res.count !== 1) throw new Error("Объявление уже взял другой сотрудник");
}

async function ownListing({ db }: Tenant, id: string, actor: Actor) {
  const l = await db.listing.findUniqueOrThrow({ where: { id } });
  if (l.status === "BOUGHT") throw new Error("Объявление уже выкуплено");
  if (l.status === "IN_WORK" && l.assigneeId !== actor.userId && !actor.isAdmin) {
    throw new Error("Объявление в работе у другого сотрудника");
  }
  return l;
}

/** Вернуть объявление в общую ленту. */
export async function releaseListing(t: Tenant, id: string, actor: Actor) {
  await ownListing(t, id, actor);
  await t.db.listing.update({ where: { id }, data: { status: "NEW", assigneeId: null, takenAt: null, rejectReason: null } });
}

/** «Не подошло». */
export async function rejectListing(t: Tenant, id: string, actor: Actor, reason: string) {
  const l = await ownListing(t, id, actor);
  if (l.status === "NEW" && !actor.isAdmin) throw new Error("Сначала возьмите объявление в работу");
  await t.db.listing.update({ where: { id }, data: { status: "REJECTED", rejectReason: reason || null } });
}

/** Товар на склад + расход из кассы по выкупу. Общая часть для выкупа сотрудником и приёмки выкупа перекупа. */
async function receiveBuybackTx(
  tx: Tx,
  t: Tenant,
  r: {
    listing: { id: string; url: string };
    userId: string; // кому засчитан выкуп
    actorId: string; // кто записал в магазине
    partnerName?: string; // выкуп приглашённого перекупа — пометка на товаре и в кассе
    locationId: string;
    warehouseId?: string | null;
    cashboxId?: string | null;
    buyPrice: number;
    name: string;
    salePrice?: number;
    method: PayMethod;
  },
) {
  const { companyId } = t;
  const mark = r.partnerName ? `Выкуп перекупа: ${r.partnerName}` : null;
  const product = await tx.product.create({
    data: { companyId, name: r.name, price: r.salePrice ?? 0, cost: r.buyPrice, description: mark },
  });
  const warehouseId = await resolveWarehouse(tx, r.locationId, r.warehouseId);
  const cashboxId = await resolveCashbox(tx, r.locationId, r.cashboxId);
  await moveStockTx(tx, {
    productId: product.id,
    warehouseId,
    qty: 1,
    type: "RECEIPT",
    userId: r.userId,
    cost: r.buyPrice,
    comment: mark ?? "Выкуп по объявлению",
    link: `/market/search/${r.listing.id}`,
  });
  await tx.cashTransaction.create({
    data: {
      companyId,
      locationId: r.locationId,
      cashboxId,
      userId: r.actorId,
      recipientId: r.partnerName ? r.userId : null,
      amount: -r.buyPrice,
      method: r.method,
      category: "Выкуп техники",
      comment: `${r.name}${r.partnerName ? ` · перекуп ${r.partnerName}` : ""} · ${r.listing.url}`.slice(0, 300),
    },
  });
  await logAction(tx, {
    companyId,
    userId: r.actorId,
    locationId: r.locationId,
    cashboxId,
    kind: "buyback",
    text: r.partnerName ? `Принят выкуп перекупа ${r.partnerName}: ${r.name}` : `Выкуп: ${r.name}`,
    amount: -r.buyPrice,
    link: `/market/search/${r.listing.id}`,
  });
  return product;
}

/**
 * «Выкупил».
 * Сотрудник магазина: техника сразу приходит на склад по цене выкупа, деньги уходят из кассы.
 * Приглашённый перекуп: выкуп записан на него и ждёт приёмки в магазине — склад и касса меняются при приёмке.
 */
export async function buyListing(
  t: Tenant,
  b: { id: string; actor: Actor; partner?: boolean; locationId?: string | null; warehouseId?: string | null; cashboxId?: string | null; buyPrice: number; productName: string; salePrice?: number; method: PayMethod },
) {
  const { db, companyId } = t;
  if (b.buyPrice <= 0) throw new Error("Укажите, за сколько выкупили");
  const name = b.productName.trim();
  if (!name) throw new Error("Укажите название техники для склада");
  const l = await ownListing(t, b.id, b.actor);
  const userId = l.status === "IN_WORK" && l.assigneeId ? l.assigneeId : b.actor.userId;
  if (!b.partner && !b.locationId) throw new Error("Нет доступной точки. Добавьте точку в настройках.");

  return db.$transaction(async (tx) => {
    // защита от двойного нажатия: выкупить можно только один раз
    const claim = await tx.listing.updateMany({
      where: { id: l.id, status: l.status },
      data: {
        status: "BOUGHT",
        assigneeId: userId,
        takenAt: l.takenAt ?? new Date(),
        boughtAt: new Date(),
        buyPrice: b.buyPrice,
        ...(b.partner ? { acceptedAt: null } : { acceptedAt: new Date(), acceptedById: b.actor.userId }),
      },
    });
    if (claim.count !== 1) throw new Error("Объявление изменилось, обновите страницу");
    if (b.partner) {
      await logAction(tx, { companyId, userId: b.actor.userId, kind: "buyback", text: `Перекуп выкупил: ${name}, везёт в магазин`, amount: b.buyPrice, link: `/market/search/${l.id}` });
      return tx.listing.findUniqueOrThrow({ where: { id: l.id } });
    }
    // фиксированный бонус запоминаем в момент выкупа: если потом поменяют настройку, начисленное не изменится
    const { bonusFixed } = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { bonusFixed: true } });
    const product = await receiveBuybackTx(tx, t, {
      listing: l,
      userId,
      actorId: b.actor.userId,
      locationId: b.locationId!,
      warehouseId: b.warehouseId,
      cashboxId: b.cashboxId,
      buyPrice: b.buyPrice,
      name,
      salePrice: b.salePrice,
      method: b.method,
    });
    return tx.listing.update({ where: { id: l.id }, data: { productId: product.id, bonus: bonusFixed } });
  });
}

/**
 * Приёмка выкупа перекупа в магазине: техника встаёт на склад с пометкой «Выкуп перекупа: имя»,
 * перекупу выдаются деньги за технику из кассы, ему начисляется бонус.
 */
export async function acceptBuyback(
  t: Tenant,
  a: { id: string; actorId: string; locationId: string; warehouseId?: string | null; cashboxId?: string | null; buyPrice: number; productName: string; salePrice?: number; method: PayMethod },
) {
  const { db, companyId } = t;
  if (a.buyPrice <= 0) throw new Error("Укажите, сколько отдаём перекупу за технику");
  const name = a.productName.trim();
  if (!name) throw new Error("Укажите название техники для склада");
  const l = await db.listing.findUniqueOrThrow({ where: { id: a.id }, include: { assignee: true } });
  if (l.status !== "BOUGHT" || l.acceptedAt) throw new Error("Этот выкуп уже принят");
  if (!l.assigneeId || !l.assignee) throw new Error("Не указан перекуп");
  const partner = l.assignee;
  return db.$transaction(async (tx) => {
    const claim = await tx.listing.updateMany({ where: { id: l.id, status: "BOUGHT", acceptedAt: null }, data: { acceptedAt: new Date(), acceptedById: a.actorId, buyPrice: a.buyPrice } });
    if (claim.count !== 1) throw new Error("Этот выкуп уже принят, обновите страницу");
    const { bonusFixed } = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { bonusFixed: true } });
    const product = await receiveBuybackTx(tx, t, {
      listing: l,
      userId: partner.id,
      actorId: a.actorId,
      partnerName: partner.name,
      locationId: a.locationId,
      warehouseId: a.warehouseId,
      cashboxId: a.cashboxId,
      buyPrice: a.buyPrice,
      name,
      salePrice: a.salePrice,
      method: a.method,
    });
    return tx.listing.update({ where: { id: l.id }, data: { productId: product.id, bonus: bonusFixed } });
  });
}

/** Магазин не принял технику перекупа (не тот телефон, дефект…): выкуп не засчитывается. */
export async function refuseBuyback({ db, companyId }: Tenant, id: string, actorId: string, reason: string) {
  const res = await db.listing.updateMany({
    where: { id, status: "BOUGHT", acceptedAt: null },
    data: { status: "REJECTED", rejectReason: `Не принят в магазине${reason ? `: ${reason}` : ""}`.slice(0, 300) },
  });
  if (res.count !== 1) throw new Error("Этот выкуп уже принят или отменён");
  await logAction(db, { companyId, userId: actorId, kind: "buyback", text: `Выкуп перекупа не принят${reason ? `: ${reason}` : ""}`, link: `/market/search/${id}` });
}

export type RatingRow = {
  userId: string;
  name: string;
  partner: boolean;
  bought: number;
  pending: number;
  spent: number;
  sold: number;
  revenue: number;
  profit: number;
  bonus: number;
  inWork: number;
  /** за всё время: начислено бонусов, выплачено и осталось выплатить */
  earnedAll: number;
  paidAll: number;
  owed: number;
};

export type ResultItem = {
  id: string;
  title: string;
  model: string | null;
  memoryGb: number | null;
  userId: string;
  userName: string;
  partner: boolean;
  boughtAt: Date;
  buyPrice: number;
  accepted: boolean;
  sold: boolean;
  revenue: number;
  profit: number;
  bonus: number;
};

/** Бонус за выкуп: фиксированная часть (запомнена при выкупе) + процент от прибыли после продажи. */
export const bonusFor = (fixed: number, profit: number, percent: number) => fixed + Math.max(0, Math.round((profit * percent) / 100));

/** Выручка и прибыль от продажи товаров, созданных при выкупе. */
async function salesOf({ db }: Tenant, productIds: string[]) {
  const saleItems = productIds.length ? await db.saleItem.findMany({ where: { productId: { in: productIds } } }) : [];
  const byProduct = new Map<string, { qty: number; revenue: number; profit: number }>();
  for (const s of saleItems) {
    const cur = byProduct.get(s.productId) ?? { qty: 0, revenue: 0, profit: 0 };
    cur.qty += s.qty;
    cur.revenue += s.qty * s.price;
    cur.profit += s.qty * (s.price - s.cost);
    byProduct.set(s.productId, cur);
  }
  return byProduct;
}

/** Бонусы за всё время по сотрудникам: начислено (только принятые в магазин выкупы), выплачено, к выплате. */
export async function bonusBalances(t: Tenant, userIds?: string[]) {
  const { db, companyId } = t;
  const { bonusPercent } = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { bonusPercent: true } });
  const who = userIds ? { assigneeId: { in: userIds } } : {};
  const all = await db.listing.findMany({ where: { status: "BOUGHT", acceptedAt: { not: null }, ...who }, select: { assigneeId: true, productId: true, bonus: true } });
  const sales = await salesOf(t, all.map((l) => l.productId).filter((x): x is string => !!x));
  const payouts = await db.buybackPayout.groupBy({ by: ["userId"], where: userIds ? { userId: { in: userIds } } : {}, _sum: { amount: true } });
  const res = new Map<string, { earned: number; paid: number; owed: number }>();
  const get = (id: string) => {
    let r = res.get(id);
    if (!r) res.set(id, (r = { earned: 0, paid: 0, owed: 0 }));
    return r;
  };
  for (const l of all) if (l.assigneeId) get(l.assigneeId).earned += bonusFor(l.bonus, (l.productId && sales.get(l.productId)?.profit) || 0, bonusPercent);
  for (const p of payouts) get(p.userId).paid += p._sum.amount ?? 0;
  for (const r of res.values()) r.owed = r.earned - r.paid;
  return res;
}

/** Выплата бонусов за выкуп из кассы. Нельзя выплатить больше, чем начислено и ещё не выплачено. */
export async function payBuybackBonus(
  t: Tenant,
  p: { userId: string; actorId: string; locationId: string; cashboxId?: string | null; amount: number; method: PayMethod; comment?: string },
) {
  const { db, companyId } = t;
  if (!(p.amount > 0)) throw new Error("Укажите сумму выплаты");
  const who = await db.user.findUniqueOrThrow({ where: { id: p.userId } });
  const owed = (await bonusBalances(t, [p.userId])).get(p.userId)?.owed ?? 0;
  if (p.amount > owed) throw new Error(`Нельзя выплатить больше, чем осталось: ${(owed / 100).toLocaleString("ru-RU")} ₽`);
  return db.$transaction(async (tx) => {
    const cashboxId = await resolveCashbox(tx, p.locationId, p.cashboxId);
    const cash = await tx.cashTransaction.create({
      data: {
        companyId,
        locationId: p.locationId,
        cashboxId,
        userId: p.actorId,
        recipientId: who.id,
        amount: -p.amount,
        method: p.method,
        category: BUYBACK_BONUS_CATEGORY,
        comment: `Бонус за выкупы: ${who.name}${p.comment ? ` · ${p.comment}` : ""}`.slice(0, 300),
      },
    });
    await logAction(tx, { companyId, userId: p.actorId, locationId: p.locationId, cashboxId, kind: "buyback", text: `Выплачен бонус за выкупы: ${who.name}`, amount: -p.amount, link: "/market/results" });
    return tx.buybackPayout.create({ data: { companyId, userId: who.id, amount: p.amount, cashTxId: cash.id, comment: p.comment || null, createdById: p.actorId } });
  });
}

/** Статья расхода для выплаты бонусов за выкуп. */
export const BUYBACK_BONUS_CATEGORY = "Бонусы за выкуп";

/**
 * Результаты выкупа за период: каждая выкупленная техника, кто и когда её выкупил,
 * за сколько продали, прибыль и начисленный бонус; итоги по сотрудникам и по дням.
 * onlyUserId — приглашённый перекуп видит только свои выкупы.
 */
export async function buybackResults(t: Tenant, from: Date, to: Date, onlyUserId?: string) {
  const { db, companyId } = t;
  const { bonusPercent } = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { bonusPercent: true } });
  const mine = onlyUserId ? { assigneeId: onlyUserId } : {};
  const bought = await db.listing.findMany({
    where: { status: "BOUGHT", boughtAt: { gte: from, lt: to }, ...mine },
    include: { assignee: true },
    orderBy: { boughtAt: "desc" },
  });
  const byProduct = await salesOf(t, bought.map((l) => l.productId).filter((x): x is string => !!x));
  const inWork = await db.listing.groupBy({ by: ["assigneeId"], where: { status: "IN_WORK", ...mine }, _count: { _all: true } });
  const users = await db.user.findMany({ where: { isActive: true, ...(onlyUserId ? { id: onlyUserId } : {}) } });
  const balances = await bonusBalances(t, onlyUserId ? [onlyUserId] : undefined);

  const rows = new Map<string, RatingRow>();
  const row = (u: { id: string; name: string; role: string }) => {
    let r = rows.get(u.id);
    if (!r) {
      const b = balances.get(u.id);
      rows.set(
        u.id,
        (r = { userId: u.id, name: u.name, partner: u.role === "PARTNER", bought: 0, pending: 0, spent: 0, sold: 0, revenue: 0, profit: 0, bonus: 0, inWork: 0, earnedAll: b?.earned ?? 0, paidAll: b?.paid ?? 0, owed: b?.owed ?? 0 }),
      );
    }
    return r;
  };
  for (const u of users) row(u);

  const items: ResultItem[] = [];
  for (const l of bought) {
    if (!l.assigneeId || !l.assignee || !l.boughtAt) continue;
    const accepted = !!l.acceptedAt;
    const s = l.productId ? byProduct.get(l.productId) : undefined;
    const profit = s?.profit ?? 0;
    // бонус перекупу начисляется только после приёмки техники в магазин
    const bonus = accepted ? bonusFor(l.bonus, profit, bonusPercent) : 0;
    const r = row(l.assignee);
    if (accepted) {
      r.bought += 1;
      r.spent += l.buyPrice ?? 0;
    } else r.pending += 1;
    r.bonus += bonus;
    if (s) {
      r.sold += 1;
      r.revenue += s.revenue;
      r.profit += profit;
    }
    items.push({
      id: l.id,
      title: l.title,
      model: l.model,
      memoryGb: l.memoryGb,
      userId: l.assigneeId,
      userName: l.assignee.name,
      partner: l.assignee.role === "PARTNER",
      boughtAt: l.boughtAt,
      buyPrice: l.buyPrice ?? 0,
      accepted,
      sold: !!s,
      revenue: s?.revenue ?? 0,
      profit,
      bonus,
    });
  }
  for (const w of inWork) if (w.assigneeId && rows.has(w.assigneeId)) rows.get(w.assigneeId)!.inWork = w._count._all;
  const employees = [...rows.values()].sort((a, b) => b.bought - a.bought || b.profit - a.profit || a.name.localeCompare(b.name));

  const total = employees.reduce(
    (t, r) => ({ bought: t.bought + r.bought, pending: t.pending + r.pending, spent: t.spent + r.spent, sold: t.sold + r.sold, revenue: t.revenue + r.revenue, profit: t.profit + r.profit, bonus: t.bonus + r.bonus, owed: t.owed + r.owed }),
    { bought: 0, pending: 0, spent: 0, sold: 0, revenue: 0, profit: 0, bonus: 0, owed: 0 },
  );
  return { employees, items, total, bonusPercent };
}

/** Выкупы перекупов, которые ещё не приняли в магазин (за всё время). */
export async function pendingBuybacks({ db }: Tenant, onlyUserId?: string) {
  return db.listing.findMany({
    where: { status: "BOUGHT", acceptedAt: null, ...(onlyUserId ? { assigneeId: onlyUserId } : {}) },
    include: { assignee: true },
    orderBy: { boughtAt: "asc" },
  });
}

/** Рейтинг выкупа за период (для совместимости): итоги по сотрудникам. */
export async function buybackRating(t: Tenant, from: Date, to: Date): Promise<RatingRow[]> {
  return (await buybackResults(t, from, to)).employees;
}
