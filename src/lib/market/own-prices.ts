// «Наша оценка»: собственный прайс выкупа компании, загружается из Excel.
// В файле по строке на модель + память (+ состояние, если цены по состояниям разные):
// рекомендуемая цена выкупа и рыночная стоимость по нашему мнению.

import ExcelJS from "exceljs";
import type { Tenant } from "../db";
import type { Table } from "../domain/import";
import { parseNum } from "../domain/import";
import { CONDITION_LABEL, CONDITIONS, type Condition, detectMemory, detectModel, IPHONE_MODELS, memoryLabel } from "./device";
import { normalize } from "../collectors/text";

export type OwnRow = { model: string; memoryGb: number; condition: Condition | ""; buyPrice: number | null; marketPrice: number | null; note: string };

const ANY_LABEL = "Любое";
export const ownConditionLabel = (c: string) => (c && c in CONDITION_LABEL ? CONDITION_LABEL[c as Condition] : ANY_LABEL);

/** Название модели из ячейки: «13 Pro», «iPhone 13 pro», «айфон 13 про» → «iPhone 13 Pro». */
export function parseModelCell(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  const exact = IPHONE_MODELS.find((m) => normalize(m) === normalize(t).replace(/\s+/g, " "));
  if (exact) return exact;
  return detectModel(t) ?? detectModel(`iphone ${t}`);
}

/** Память из ячейки: «128», «128 ГБ», «1 ТБ», «1024». */
export function parseMemoryCell(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    if (n === 1 || n === 1024) return 1024;
    return [64, 128, 256, 512].includes(n) ? n : null;
  }
  return detectMemory(t);
}

/** Состояние из ячейки. Пусто или «любое» — цена для любого состояния. undefined — не понял. */
export function parseConditionCell(s: string): Condition | "" | undefined {
  const t = normalize(s.trim());
  if (!t || /^(любое|любой|все|всё|-|—)$/.test(t)) return "";
  const byLabel = CONDITIONS.find((c) => normalize(CONDITION_LABEL[c]) === t);
  if (byLabel) return byLabel;
  if (/^нов/.test(t)) return "NEW";
  if (/^отлич|^идеал/.test(t)) return "EXCELLENT";
  if (/^хорош/.test(t)) return "GOOD";
  if (/^удовл|^средн/.test(t)) return "FAIR";
  if (/ремонт|^битый|^на запчаст/.test(t)) return "REPAIR";
  const code = CONDITIONS.find((c) => c.toLowerCase() === t);
  return code ?? undefined;
}

const rub = (s: string | undefined) => {
  const n = parseNum(s);
  return n === null || n <= 0 ? null : Math.round(n * 100);
};

/** Разбирает таблицу из Excel. Колонки ищутся по словам в заголовке, порядок не важен. */
export function parseOwnPrices(table: Table): { rows: OwnRow[]; errors: string[] } {
  const head = table.head.map((h) => normalize(h));
  const col = (re: RegExp, skip: number[] = []) => head.findIndex((h, i) => !skip.includes(i) && re.test(h));
  const iModel = col(/модел|устройств|телефон|^model/);
  const iMem = col(/памят|объ[её]м|^gb|^гб|storage|memory/);
  const iCond = col(/состоян|condition/);
  const iBuy = col(/выкуп|закуп|рекоменд|предлож|^buy/);
  const iMarket = col(/рыноч|рынок|продаж|^market/, [iBuy]);
  const iNote = col(/коммент|примеч|заметк|^note/);
  const missing = [iModel < 0 && "«Модель»", iMem < 0 && "«Память»", iBuy < 0 && iMarket < 0 && "«Рекомендуемая цена выкупа» или «Рыночная стоимость»"].filter(Boolean);
  if (missing.length) throw new Error(`В файле не нашёл колонки: ${missing.join(", ")}. Скачайте шаблон и заполните его.`);

  const rows: OwnRow[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  table.rows.forEach((r, idx) => {
    const line = idx + 2;
    const rawModel = r[iModel] ?? "";
    if (!rawModel.trim()) return;
    const model = parseModelCell(rawModel);
    const memoryGb = parseMemoryCell(r[iMem] ?? "");
    const condition = iCond >= 0 ? parseConditionCell(r[iCond] ?? "") : "";
    const buyPrice = iBuy >= 0 ? rub(r[iBuy]) : null;
    const marketPrice = iMarket >= 0 ? rub(r[iMarket]) : null;
    if (!model) return void errors.push(`Строка ${line}: не понял модель «${rawModel}»`);
    if (!memoryGb) return void errors.push(`Строка ${line}: не понял память «${r[iMem] ?? ""}»`);
    if (condition === undefined) return void errors.push(`Строка ${line}: не понял состояние «${r[iCond] ?? ""}»`);
    if (buyPrice === null && marketPrice === null) return void errors.push(`Строка ${line}: нет ни цены выкупа, ни рыночной стоимости`);
    const key = `${model}|${memoryGb}|${condition}`;
    const row: OwnRow = { model, memoryGb, condition, buyPrice, marketPrice, note: iNote >= 0 ? (r[iNote] ?? "").trim().slice(0, 300) : "" };
    const prev = seen.get(key);
    if (prev !== undefined) {
      rows[prev] = row; // повтор: берём последнюю строку
      errors.push(`Строка ${line}: ${model} ${memoryLabel(memoryGb)} ${ownConditionLabel(condition)} повторяется — взята эта строка`);
    } else {
      seen.set(key, rows.length);
      rows.push(row);
    }
  });
  return { rows, errors };
}

/** Новая загрузка полностью заменяет прайс компании. */
export async function replaceOwnPrices(t: Tenant, rows: OwnRow[], userId: string) {
  await t.db.$transaction(async (tx) => {
    await tx.marketOwnPrice.deleteMany({});
    if (rows.length)
      await tx.marketOwnPrice.createMany({
        data: rows.map((r, i) => ({ ...r, companyId: t.companyId, sortKey: i, createdById: userId })),
      });
  });
}

export async function clearOwnPrices(t: Tenant) {
  await t.db.marketOwnPrice.deleteMany({});
}

/** Сколько строк в прайсе и когда его загрузили. */
export async function ownPriceInfo(t: Tenant) {
  const [count, last] = await Promise.all([t.db.marketOwnPrice.count(), t.db.marketOwnPrice.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } })]);
  return { count, uploadedAt: last?.createdAt ?? null };
}

export type OwnPick = { buyPrice: number | null; marketPrice: number | null; note: string; exact: boolean } | null;

/** Наша оценка для модели и памяти: цена для выбранного состояния и для всех остальных. */
export async function ownEstimate(t: Tenant, model: string, memoryGb: number, condition: Condition) {
  const rows = await t.db.marketOwnPrice.findMany({ where: { model, memoryGb } });
  const any = rows.find((r) => r.condition === "");
  const pick = (c: Condition): OwnPick => {
    const r = rows.find((x) => x.condition === c) ?? any;
    return r ? { buyPrice: r.buyPrice, marketPrice: r.marketPrice, note: r.note, exact: r.condition === c } : null;
  };
  const byCondition = Object.fromEntries(CONDITIONS.map((c) => [c, pick(c)])) as Record<Condition, OwnPick>;
  return { picked: byCondition[condition], byCondition, hasAny: rows.length > 0 };
}

/** Самая выгодная цена выкупа по модели и памяти — для таблицы рынка внизу страницы. */
export async function ownBuyMap(t: Tenant) {
  const rows = await t.db.marketOwnPrice.findMany({ select: { model: true, memoryGb: true, condition: true, buyPrice: true } });
  const rank = (c: string) => (c === "" ? 0 : c === "GOOD" ? 1 : 2);
  const best = new Map<string, { price: number; rank: number }>();
  for (const r of rows) {
    if (r.buyPrice === null) continue;
    const k = `${r.model}|${r.memoryGb}`;
    const cur = best.get(k);
    if (!cur || rank(r.condition) < cur.rank) best.set(k, { price: r.buyPrice, rank: rank(r.condition) });
  }
  const map = new Map([...best].map(([k, v]) => [k, v.price]));
  return map;
}

const HEAD = ["Модель", "Память", "Состояние", "Рекомендуемая цена выкупа, ₽", "Рыночная стоимость, ₽", "Комментарий"];

/** Шаблон Excel. Если прайс уже загружен — в шаблоне текущие цены, чтобы поправить и загрузить заново. */
export async function ownPriceWorkbook(t: Tenant): Promise<Buffer> {
  const rows = await t.db.marketOwnPrice.findMany({ orderBy: { sortKey: "asc" } });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Наш прайс", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [{ width: 22 }, { width: 10 }, { width: 22 }, { width: 30 }, { width: 24 }, { width: 40 }];
  ws.addRow(HEAD).eachCell((c) => {
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEFF" } };
  });
  const data: (string | number)[][] = rows.length
    ? rows.map((r) => [r.model, memoryLabel(r.memoryGb), ownConditionLabel(r.condition), r.buyPrice === null ? "" : r.buyPrice / 100, r.marketPrice === null ? "" : r.marketPrice / 100, r.note])
    : [
        ["iPhone 13", "128 ГБ", ANY_LABEL, 26000, 33000, "пример — замените своими ценами"],
        ["iPhone 13 Pro", "256 ГБ", "Отличное", 38000, 47000, ""],
        ["iPhone 13 Pro", "256 ГБ", "Хорошее", 35000, 44000, ""],
        ["iPhone 13 Pro", "256 ГБ", "Требуется ремонт", 22000, 30000, "цена без учёта ремонта"],
        ["iPhone 15 Pro Max", "256 ГБ", ANY_LABEL, 70000, 82000, ""],
      ];
  for (const r of data) ws.addRow(r);
  const last = Math.max(data.length + 1, 500);
  const condList = `"${[ANY_LABEL, ...CONDITIONS.map((c) => CONDITION_LABEL[c])].join(",")}"`;
  const memList = `"${[64, 128, 256, 512, 1024].map(memoryLabel).join(",")}"`;
  for (let i = 2; i <= last; i++) {
    ws.getCell(`B${i}`).dataValidation = { type: "list", allowBlank: true, formulae: [memList] };
    ws.getCell(`C${i}`).dataValidation = { type: "list", allowBlank: true, formulae: [condList] };
    ws.getCell(`D${i}`).numFmt = "#,##0";
    ws.getCell(`E${i}`).numFmt = "#,##0";
  }

  const ms = wb.addWorksheet("Модели");
  ms.columns = [{ width: 24 }];
  ms.addRow(["Модели, которые понимает CRM"]).font = { bold: true };
  for (const m of IPHONE_MODELS) ms.addRow([m]);
  for (let i = 2; i <= last; i++) ws.getCell(`A${i}`).dataValidation = { type: "list", allowBlank: true, showErrorMessage: false, formulae: [`Модели!$A$2:$A$${IPHONE_MODELS.length + 1}`] };

  const help = wb.addWorksheet("Как заполнять");
  help.columns = [{ width: 110 }];
  [
    "Одна строка — одна модель и память. Модель можно выбрать из списка или написать как удобно: «13 Pro», «айфон 13 про».",
    "Память: 64 ГБ, 128 ГБ, 256 ГБ, 512 ГБ или 1 ТБ (можно просто число: 128).",
    `Состояние: «${ANY_LABEL}» — одна цена на все состояния. Если цены разные — сделайте по строке на каждое состояние:`,
    `   ${CONDITIONS.map((c) => CONDITION_LABEL[c]).join(", ")}. Если нужного состояния нет — CRM возьмёт строку «${ANY_LABEL}».`,
    "Рекомендуемая цена выкупа — сколько предлагать продавцу. Рыночная стоимость — за сколько такой телефон реально продать, по вашему мнению.",
    "Цены в рублях, без копеек. Можно заполнить только одну из двух цен.",
    "Комментарий необязателен — его увидит менеджер рядом с ценой.",
    "Загрузка нового файла полностью заменяет старый прайс. Чтобы поправить цены — скачайте этот файл из CRM, измените и загрузите снова.",
  ].forEach((s) => help.addRow([s]));

  return Buffer.from(await wb.xlsx.writeBuffer());
}
