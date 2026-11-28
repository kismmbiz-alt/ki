import { beforeAll, describe, expect, it } from "vitest";
import { execSync } from "child_process";
import { tenant } from "@/lib/db";
import { createCompany } from "@/lib/domain/company";
import { parseIphonePrice } from "@/lib/iphones/parse";
import { esimOnly, noteInfo, regionLabel } from "@/lib/iphones/guide";
import { calcPrice, extrasState, lastScheduled, parseTimes, readConfig } from "@/lib/iphones/config";
import { importManual, pickPricePosts, priceItem, priceList } from "@/lib/iphones/domain";

const uniq = () => Math.random().toString(36).slice(2, 8);

// Пример в формате, как пишут поставщики (вымышленные цены)
const PRICE = `28/11/2026

Гарантия 14 дней со дня покупки 🛍
 🛡 +3 месяца -3.000

            ✏️✏️✏️✏️✏️✏️
🇺🇸 17 Pro Max 256 Deep Blue — 112.500
🇺🇸 17 Pro Max 256 Cosmic Orange — 113.000*
🇯🇵 17 Pro Max 256 Silver eSIM -111 000
🇺🇸 17 Pro Max 1TB Silver — 151.000
🇮🇳iPhone 16 128 Black — 61500
🇮🇳 16 128 White — 61.000
🇮🇳 16 128 Pink — 6.100
🇺🇸 17 Pro Max 512 Deep Blue — 🚗
iPhone 17 Pro
256 Silver — 99 000
256 Cosmic Orange — 99.500
🇭🇰 iPhone Air 256 Sky Blue (2 SIM) — 84.000
🇮🇳 16e 128 Black — 47.000

AirPods
🎧AirPods 4 (2024)-10.000
🇺🇸iPad 11 2025 128 Silver Wi-Fi-39.300
`;

const SAMSUNG = `29/11/2026
🇮🇳 S25 12/256 Blue Black — 54.500
🇦🇪 S25 Ultra 12/1TB Gray-80.000
🇮🇳 Galaxy Watch 8 SM-L320 40mm Graphite 16700
🇷🇺 Яндекс Станция 3 Black — 24 000
🇷🇺 Honor X9e Pro 8/256GB Gold — 32900
Air 13 M4
🇮🇳 Air 13 Midnight (M4, 16GB, 1TB) Z1CY000YL — 143500
🇮🇳 Air 15 Sky Blue (M4, 24GB, 1TB) Z1HF001EF — 170300
🇮🇳 Air 13 Silver (M4, 16GB, 1TB) Z1CT00238 — 145500
[MHWW4]  Pro 14 (M6 16/1Tb) Silver — 182.000`;

describe("разбор прайса iPhone", () => {
  it("модели, память, цвет, регион и цена; лишнее и опечатки пропускаются", () => {
    const r = parseIphonePrice(PRICE);
    const rows = r.items.map((i) => [i.model, i.memory, i.color, i.region, i.cost / 100]);
    expect(rows).toEqual([
      ["iPhone 16", "128 ГБ", "Black", "IN", 61500],
      ["iPhone 16", "128 ГБ", "White", "IN", 61000],
      ["iPhone 16e", "128 ГБ", "Black", "IN", 47000],
      ["iPhone Air", "256 ГБ", "Sky Blue", "HK 2 SIM", 84000],
      ["iPhone 17 Pro", "256 ГБ", "Cosmic Orange", "", 99500],
      ["iPhone 17 Pro", "256 ГБ", "Silver", "", 99000],
      ["iPhone 17 Pro Max", "256 ГБ", "Cosmic Orange", "US", 113000],
      ["iPhone 17 Pro Max", "256 ГБ", "Deep Blue", "US", 112500],
      ["iPhone 17 Pro Max", "256 ГБ", "Silver", "JP eSIM", 111000],
      ["iPhone 17 Pro Max", "1 ТБ", "Silver", "US", 151000],
    ]);
    // «6.100» вместо «61.000» — не цена (меньше 5 000 ₽ после разбора) и не попадает в прайс
    expect(rows.find((x) => x[2] === "Pink")).toBeUndefined();
  });

  it("в посте с Samsung и техникой нет iPhone", () => {
    expect(parseIphonePrice(SAMSUNG).items).toEqual([]);
    const picked = pickPricePosts([
      { id: 10, text: SAMSUNG },
      { id: 20, text: PRICE },
    ]);
    expect(picked.ids).toEqual([20]);
  });

  it("формат «цена посередине, флаги и пометки после»", () => {
    const r = parseIphonePrice(`iPhone 18 Pro Max  256/512/1TB/2TB
18 Pro Max 256 Black-125.000🇰🇷🇭🇰(1 sim+e sim)
18 Pro Max 256 White-116.000🇺🇸(е s5m) актив 🔥
17 Pro 512 Silver — 106000 🇭🇰(1sim+e sim) ASIS
17 Pro Max 512 Orange-107.000🇭🇰(1sim+e sim) замена дисплея в СЦ
Air 1TB Space Black  - 83000 🇯🇵(e sim)ASIS
iPhone Duo 256 Star White-189.500🇯🇵🇺🇸🇭🇰
13 128 Midnight CPO — 43500 🇯🇵
14 512 Purple -59.000*🇮🇳
16 Prо Maх 256 Desert-96.500🇨🇳
18 Pro Max 1Tb Silver-🚗🇯🇵🇺🇸e sim)
iPhone 18 Pro Silicone Case with MagSafe - Magenta - 6.900`);
    const rows = r.items.map((i) => [i.model, i.memory, i.color, i.note, i.cost / 100]);
    expect(rows).toContainEqual(["iPhone 18 Pro Max", "256 ГБ", "Black", "", 125000]);
    expect(rows).toContainEqual(["iPhone 18 Pro Max", "256 ГБ", "White", "актив", 116000]);
    expect(rows).toContainEqual(["iPhone 17 Pro", "512 ГБ", "Silver", "ASIS", 106000]);
    expect(rows.find((x) => x[2] === "Orange")?.[3]).toMatch(/замена/);
    expect(rows).toContainEqual(["iPhone Air", "1 ТБ", "Space Black", "ASIS", 83000]);
    expect(rows.find((x) => x[0] === "iPhone Duo")?.[4]).toBe(189500);
    expect(rows).toContainEqual(["iPhone 13", "128 ГБ", "Midnight", "CPO", 43500]);
    expect(rows).toContainEqual(["iPhone 14", "512 ГБ", "Purple", "", 59000]);
    expect(rows).toContainEqual(["iPhone 16 Pro Max", "256 ГБ", "Desert", "", 96500]); // русские «о» и «х»
    expect(r.items).toHaveLength(9); // чехол и «в пути» без цены не попадают
    expect(r.items.find((i) => i.color === "Black" && i.model === "iPhone 18 Pro Max")!.region).toMatch(/KR\/HK.*SIM\+eSIM/);
  });

  it("справка: страна и SIM по-русски", () => {
    expect(regionLabel("JP/US eSIM")).toBe("Япония / США · только eSIM");
    expect(regionLabel("IN SIM+eSIM")).toBe("Индия · SIM + eSIM");
    expect(regionLabel("HK 2 SIM")).toBe("Гонконг · 2 SIM");
    expect(regionLabel("eSIM")).toBe("только eSIM");
    expect(esimOnly("US eSIM")).toBe(true);
    expect(noteInfo("ASIS, замена в СЦ").map((n) => n.note)).toEqual(["ASIS", "замена в СЦ"]);
  });

  it("опечатка в 1,7 раза от медианы не попадает в прайс", () => {
    const r = parseIphonePrice(`🇺🇸 17 256 Black — 80.000
🇺🇸 17 256 White — 81.000
🇺🇸 17 256 Blue — 80.500
🇺🇸 17 256 Green — 810.000`);
    expect(r.items.map((i) => i.color)).toEqual(["Black", "Blue", "White"]);
    expect(r.skipped[0]).toMatch(/опечатку/);
  });
});

describe("цена клиенту и плюшки", () => {
  const cfg = readConfig({
    tiers: [
      { from: 0, pct: 0, fixed: 500000 },
      { from: 10000000, pct: 300, fixed: 0 },
    ],
    expenses: [
      { id: "d", name: "Доставка", kind: "fixed", value: 50000 },
      { id: "i", name: "Страхование", kind: "percent", value: 100 },
    ],
    extras: [
      { id: "glass", name: "Стекло", cost: 30000, active: true },
      { id: "case", name: "Чехол", cost: 50000, active: true },
      { id: "charger", name: "Блок", cost: 150000, active: true },
      { id: "off", name: "Выключено", cost: 1, active: false },
    ],
    minProfit: 200000,
    roundTo: 50000,
  });

  it("закупка + расходы + наценка, округление вверх", () => {
    const c = calcPrice(cfg, 8000000, 20000);
    // база 80 200, расходы 500 + 802 = 1 302, себестоимость 81 502, +5 000 = 86 502 → 87 000
    expect(c.full).toBe(8150200);
    expect(c.price).toBe(8700000);
    expect(c.profit).toBe(549800);
    expect(c.budget).toBe(349800);
    // ступень от 100 000 ₽: +3%
    expect(calcPrice(cfg, 12000000).price).toBe(Math.ceil(((12000000 + 50000 + 120000) * 1.03) / 50000) * 50000);
  });

  it("плюшки: что выбрано и что ещё влезает, без ухода в минус", () => {
    const c = calcPrice(cfg, 8000000, 20000); // на плюшки 3 498 ₽
    const s1 = extrasState(cfg, c.budget, []);
    expect(s1.items.map((e) => [e.id, e.fits])).toEqual([
      ["glass", true],
      ["case", true],
      ["charger", true],
    ]);
    const s2 = extrasState(cfg, c.budget, ["charger", "case"]); // осталось 1 498 ₽
    expect(s2.items.find((e) => e.id === "glass")!.fits).toBe(true);
    const s3 = extrasState(cfg, c.budget, ["charger", "case", "glass"]);
    expect(s3.left).toBe(349800 - 230000);
    // бюджет меньше выбранного — лишнее снимается
    expect(extrasState(cfg, 60000, ["glass", "case"]).chosen).toEqual(["glass"]);
  });
});

describe("обновление по расписанию", () => {
  it("время и последний слот по екатеринбургскому времени", () => {
    expect(parseTimes("14:00, 9.30 18 25:00 abc")).toEqual(["09:30", "14:00", "18:00"]);
    const cfg = { refreshAt: ["14:00"], timeZone: "Asia/Yekaterinburg" };
    // 14:20 по Екатеринбургу = 09:20 UTC → слот сегодня 09:00 UTC
    expect(lastScheduled(cfg, new Date("2026-11-28T09:20:00Z"))!.toISOString()).toBe("2026-11-28T09:00:00.000Z");
    // 13:00 по Екатеринбургу → вчерашний слот
    expect(lastScheduled(cfg, new Date("2026-11-28T08:00:00Z"))!.toISOString()).toBe("2026-11-27T09:00:00.000Z");
    expect(lastScheduled({ refreshAt: [], timeZone: "Asia/Yekaterinburg" })).toBeNull();
    expect(readConfig({}).refreshAt).toEqual(["14:00"]);
    expect(readConfig({ refreshAt: [] }).refreshAt).toEqual([]);
  });
});

describe("изоляция и тайна поставщика", () => {
  beforeAll(() => {
    execSync("npx prisma migrate deploy", { env: process.env, stdio: "ignore" });
  });

  it("другая компания не видит прайс; менеджер не получает закупку и источник", async () => {
    const a = await createCompany({ companyName: "Айфоны А", ownerName: "А", email: `ia-${uniq()}@test.ru`, password: "password123" });
    const b = await createCompany({ companyName: "Айфоны Б", ownerName: "Б", email: `ib-${uniq()}@test.ru`, password: "password123" });
    const ta = tenant(a.company.id);
    const tb = tenant(b.company.id);
    const s = await ta.db.iphoneSupplier.create({
      data: { companyId: a.company.id, alias: "Поставщик 1", name: "СекретныйКанал", url: "https://t.me/secret_supplier_x", postIds: [] },
    });
    await importManual(ta, s.id, PRICE);

    // компания Б не видит ни поставщика, ни строк прайса, ни отдельной позиции по id
    expect(await tb.db.iphoneSupplier.count()).toBe(0);
    expect(await tb.db.iphonePrice.count()).toBe(0);
    const any = await ta.db.iphonePrice.findFirstOrThrow();
    expect(await priceItem(tb, any.id)).toBeNull();
    expect((await priceList(tb, { supplierId: "best", admin: true })).rows).toEqual([]);
    await expect(importManual(tb, s.id, PRICE)).rejects.toThrow();

    // менеджер: только псевдоним и цена клиенту
    const m = await priceList(ta, { supplierId: "best", admin: false });
    expect(m.rows.length).toBe(10);
    const json = JSON.stringify(m.rows) + JSON.stringify(m.suppliers);
    expect(json).not.toMatch(/Секретн|secret_supplier|t\.me/);
    expect(Object.keys(m.rows[0]).sort()).toEqual(["color", "extrasFit", "id", "memory", "model", "note", "price", "region", "supplier"]);
    // руководитель видит закупку и прибыль
    const adm = await priceList(ta, { supplierId: s.id, admin: true, q: "17 pro max 1tb" });
    expect(adm.rows).toHaveLength(1);
    expect((adm.rows[0] as unknown as { cost: number }).cost).toBe(15100000);
  });
});
