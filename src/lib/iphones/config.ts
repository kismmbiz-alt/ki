/**
 * Настройки руководителя для «Новых iPhone»: наценка, расходы, плюшки.
 * Хранятся в Company.iphoneConfig (JSON). Все суммы — в копейках.
 */

export type MarkupTier = { from: number; pct: number; fixed: number }; // от какой закупки действует; % и ₽ сверху
export type Expense = { id: string; name: string; kind: "fixed" | "percent"; value: number }; // value: коп. или % ×100
export type Extra = { id: string; name: string; cost: number; active: boolean };

export type IphoneConfig = {
  tiers: MarkupTier[];
  expenses: Expense[];
  extras: Extra[];
  minProfit: number; // меньше этой прибыли с телефона не опускаемся даже с плюшками
  roundTo: number; // округлять цену клиенту вверх до, коп. (100 ₽ = 10000)
};

export const DEFAULT_CONFIG: IphoneConfig = {
  tiers: [{ from: 0, pct: 0, fixed: 500000 }],
  expenses: [
    { id: "delivery", name: "Доставка", kind: "fixed", value: 50000 },
    { id: "insurance", name: "Страхование", kind: "percent", value: 100 },
  ],
  extras: [
    { id: "glass", name: "Защитное стекло", cost: 30000, active: true },
    { id: "case", name: "Чехол", cost: 50000, active: true },
    { id: "charger", name: "Блок питания 20W", cost: 150000, active: true },
  ],
  minProfit: 200000,
  roundTo: 50000,
};

const num = (v: unknown, def = 0) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : def);
const text = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Читает настройки из базы; всё непонятное заменяет значениями по умолчанию. */
export function readConfig(raw: unknown): IphoneConfig {
  if (!raw || typeof raw !== "object") return structuredClone(DEFAULT_CONFIG);
  const r = raw as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => x && typeof x === "object") : []);
  const tiers = arr(r.tiers)
    .map((t) => ({ from: Math.max(0, num(t.from)), pct: Math.max(0, num(t.pct)), fixed: Math.max(0, num(t.fixed)) }))
    .sort((a, b) => a.from - b.from);
  return {
    tiers: tiers.length ? tiers : structuredClone(DEFAULT_CONFIG.tiers),
    expenses: arr(r.expenses)
      .map((e) => ({ id: text(e.id, 40), name: text(e.name), kind: e.kind === "percent" ? ("percent" as const) : ("fixed" as const), value: Math.max(0, num(e.value)) }))
      .filter((e) => e.id && e.name),
    extras: arr(r.extras)
      .map((e) => ({ id: text(e.id, 40), name: text(e.name), cost: Math.max(0, num(e.cost)), active: e.active !== false }))
      .filter((e) => e.id && e.name),
    minProfit: Math.max(0, num(r.minProfit, DEFAULT_CONFIG.minProfit)),
    roundTo: Math.max(100, num(r.roundTo, DEFAULT_CONFIG.roundTo)),
  };
}

export type Calc = {
  base: number; // закупка + расход поставщика
  expenses: number; // доставка, страховка и т. п.
  full: number; // полная себестоимость
  price: number; // цена для клиента
  profit: number; // прибыль без плюшек
  budget: number; // сколько можно потратить на плюшки, не опускаясь ниже минимальной прибыли
};

/** Считает цену для клиента по закупке у поставщика. */
export function calcPrice(cfg: IphoneConfig, cost: number, supplierExtra = 0): Calc {
  const base = cost + supplierExtra;
  const expenses = cfg.expenses.reduce((s, e) => s + (e.kind === "fixed" ? e.value : Math.round((base * e.value) / 10000)), 0);
  const full = base + expenses;
  const tier = [...cfg.tiers].reverse().find((t) => base >= t.from) ?? cfg.tiers[0] ?? { pct: 0, fixed: 0 };
  const raw = full + Math.round((full * tier.pct) / 10000) + tier.fixed;
  // цена не ниже себестоимости + минимальной прибыли, округление вверх
  const floor = Math.max(raw, full + cfg.minProfit);
  const price = Math.ceil(floor / cfg.roundTo) * cfg.roundTo;
  const profit = price - full;
  return { base, expenses, full, price, profit, budget: profit - cfg.minProfit };
}

/**
 * Какие плюшки ещё можно дать, если уже выбраны `chosen`.
 * Возвращает для каждой активной плюшки: выбрана ли она и поместится ли (без сумм — их менеджер не видит).
 */
export function extrasState(cfg: IphoneConfig, budget: number, chosen: string[]) {
  const active = cfg.extras.filter((e) => e.active);
  const picked = active.filter((e) => chosen.includes(e.id));
  let left = budget - picked.reduce((s, e) => s + e.cost, 0);
  // если выбранное уже не помещается (настройки поменяли) — снимаем с конца
  while (left < 0 && picked.length) left += picked.pop()!.cost;
  const pickedIds = new Set(picked.map((e) => e.id));
  return {
    left,
    items: active.map((e) => ({ id: e.id, name: e.name, chosen: pickedIds.has(e.id), fits: pickedIds.has(e.id) || e.cost <= left })),
    chosen: [...pickedIds],
  };
}

/** Сколько плюшек можно дать «по максимуму» — для подсказки в списке: самые дешёвые первыми. */
export function extrasFitCount(cfg: IphoneConfig, budget: number) {
  let left = budget;
  let n = 0;
  for (const e of cfg.extras.filter((x) => x.active).sort((a, b) => a.cost - b.cost)) {
    if (e.cost > left) break;
    left -= e.cost;
    n++;
  }
  return n;
}
