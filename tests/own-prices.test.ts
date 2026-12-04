import { beforeAll, describe, expect, it } from "vitest";
import { execSync } from "child_process";
import ExcelJS from "exceljs";
import { tenant } from "@/lib/db";
import { createCompany } from "@/lib/domain/company";
import { readTable } from "@/lib/domain/import";
import { canEditOwnPrices, deleteOwnPrice, listOwnPrices, ownEstimate, ownPriceInfo, ownPriceWorkbook, parseOwnPrices, replaceOwnPrices, saveOwnPrice } from "@/lib/market/own-prices";

const uniq = () => Math.random().toString(36).slice(2, 8);
const mk = (n: string) => createCompany({ companyName: n, ownerName: "Кирилл", email: `${uniq()}@test.ru`, password: "password123" });

beforeAll(() => {
  execSync("npx prisma migrate deploy", { env: process.env, stdio: "ignore" });
});

describe("Наша оценка из Excel", () => {
  it("понимает модели, память и состояние в свободной записи", () => {
    const { rows, errors } = parseOwnPrices({
      head: ["Модель", "Память", "Состояние", "Рекомендуемая цена выкупа, ₽", "Рыночная стоимость, ₽", "Комментарий"],
      rows: [
        ["13 Pro", "256", "Хорошее", "35 000", "44000", ""],
        ["айфон 13 про", "256 ГБ", "", "33000", "42000", "любое"],
        ["iPhone 15 Pro Max", "1 ТБ", "отличное", "90000", "", ""],
        ["Samsung", "128", "", "1", "2", ""],
        ["iPhone 12", "128", "", "", "", ""],
      ],
    });
    expect(rows).toEqual([
      { model: "iPhone 13 Pro", memoryGb: 256, condition: "GOOD", buyPrice: 3500000, marketPrice: 4400000, note: "" },
      { model: "iPhone 13 Pro", memoryGb: 256, condition: "", buyPrice: 3300000, marketPrice: 4200000, note: "любое" },
      { model: "iPhone 15 Pro Max", memoryGb: 1024, condition: "EXCELLENT", buyPrice: 9000000, marketPrice: null, note: "" },
    ]);
    expect(errors).toHaveLength(2);
  });

  it("шаблон читается обратно, загрузка заменяет прайс, компании не видят чужой прайс", async () => {
    const a = await mk("А");
    const b = await mk("Б");
    const ta = tenant(a.company.id);
    const tb = tenant(b.company.id);

    // пустой шаблон с примерами
    const buf = await ownPriceWorkbook(ta);
    const file = new File([new Uint8Array(buf)], "t.xlsx");
    const parsed = parseOwnPrices(await readTable(file));
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.length).toBe(5);
    await replaceOwnPrices(ta, parsed.rows, a.owner.id);
    expect((await ownPriceInfo(ta)).count).toBe(5);

    const e = await ownEstimate(ta, "iPhone 13 Pro", 256, "FAIR");
    expect(e.picked).toBeNull(); // в примере нет «Любое» для 13 Pro
    expect((await ownEstimate(ta, "iPhone 13 Pro", 256, "GOOD")).picked?.buyPrice).toBe(3500000);
    expect((await ownEstimate(ta, "iPhone 13", 128, "FAIR")).picked).toMatchObject({ buyPrice: 2600000, exact: false });

    // повторная загрузка заменяет всё
    await replaceOwnPrices(ta, [{ model: "iPhone 11", memoryGb: 64, condition: "", buyPrice: 900000, marketPrice: 1400000, note: "" }], a.owner.id);
    expect((await ownPriceInfo(ta)).count).toBe(1);
    expect((await ownEstimate(ta, "iPhone 13", 128, "GOOD")).picked).toBeNull();

    // изоляция
    expect((await ownPriceInfo(tb)).count).toBe(0);
    expect((await ownEstimate(tb, "iPhone 11", 64, "GOOD")).picked).toBeNull();
    await replaceOwnPrices(tb, [], b.owner.id);
    expect((await ownPriceInfo(ta)).count).toBe(1);

    // выгрузка текущего прайса
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await ownPriceWorkbook(ta)) as unknown as ArrayBuffer);
    expect(wb.worksheets[0].getRow(2).getCell(1).value).toBe("iPhone 11");
  });

  it("ручная правка и добавление модели сохраняются при новой загрузке Excel", async () => {
    const a = await mk("В");
    const b = await mk("Г");
    const ta = tenant(a.company.id);
    const uid = a.owner.id;
    const fileRow = (model: string, mem: number, buy: number) => ({ model, memoryGb: mem, condition: "" as const, buyPrice: buy, marketPrice: buy + 500000, note: "" });
    await replaceOwnPrices(ta, [fileRow("iPhone 13", 128, 2600000), fileRow("iPhone 14", 128, 3500000)], uid);

    // поправили цену у строки из файла
    const [r13] = await listOwnPrices(ta, { model: "iPhone 13" });
    await saveOwnPrice(ta, { id: r13.id, model: "iPhone 13", memoryGb: 128, condition: "", buyPrice: 2700000, marketPrice: 3400000, note: "сам" }, uid);
    // добавили новую модель
    expect((await saveOwnPrice(ta, { model: "iPhone 12", memoryGb: 64, condition: "GOOD", buyPrice: 1500000, marketPrice: null, note: "" }, uid)).created).toBe(true);
    // та же модель/память/состояние ещё раз — обновление, а не дубль
    expect((await saveOwnPrice(ta, { model: "iPhone 12", memoryGb: 64, condition: "GOOD", buyPrice: 1600000, marketPrice: null, note: "" }, uid)).created).toBe(false);
    expect(await ownPriceInfo(ta)).toMatchObject({ count: 3, manual: 2 });
    await expect(saveOwnPrice(ta, { model: "iPhone 12", memoryGb: 64, condition: "", buyPrice: null, marketPrice: null, note: "" }, uid)).rejects.toThrow();
    // переименовать строку в уже существующую — ошибка
    await expect(saveOwnPrice(ta, { id: r13.id, model: "iPhone 12", memoryGb: 64, condition: "GOOD", buyPrice: 1, marketPrice: null, note: "" }, uid)).rejects.toThrow(/уже есть/);

    // новый Excel без iPhone 12, но с iPhone 13: ручная 12 остаётся, ручная 13 заменена файлом — и мы об этом говорим
    const res = await replaceOwnPrices(ta, [fileRow("iPhone 13", 128, 2500000), fileRow("iPhone 15", 128, 5000000)], uid);
    expect(res.kept).toBe(1);
    expect(res.overwritten).toEqual(["iPhone 13 128 ГБ · Любое"]);
    expect((await ownEstimate(ta, "iPhone 12", 64, "GOOD")).picked?.buyPrice).toBe(1600000);
    expect((await ownEstimate(ta, "iPhone 13", 128, "GOOD")).picked?.buyPrice).toBe(2500000);
    expect((await ownEstimate(ta, "iPhone 14", 128, "GOOD")).picked).toBeNull();
    expect(await ownPriceInfo(ta)).toMatchObject({ count: 3, manual: 1 });

    // чужая компания не может удалить нашу строку
    const [r12] = await listOwnPrices(ta, { model: "iPhone 12" });
    await deleteOwnPrice(tenant(b.company.id), r12.id);
    expect((await listOwnPrices(ta, { model: "iPhone 12" })).length).toBe(1);
    await deleteOwnPrice(ta, r12.id);
    expect((await listOwnPrices(ta, { model: "iPhone 12" })).length).toBe(0);
  });

  it("менять прайс могут владелец, администратор и должность с правом ownPrices", () => {
    expect(canEditOwnPrices({ role: "OWNER" })).toBe(true);
    expect(canEditOwnPrices({ role: "ADMIN" })).toBe(true);
    expect(canEditOwnPrices({ role: "MANAGER" })).toBe(false);
    expect(canEditOwnPrices({ role: "MANAGER", perms: ["buyback", "ownPrices"] })).toBe(true);
    expect(canEditOwnPrices({ role: "PARTNER", perms: ["buyback", "ownPrices"] })).toBe(false);
  });
});
