import { beforeAll, describe, expect, it } from "vitest";
import { execSync } from "child_process";
import ExcelJS from "exceljs";
import { tenant } from "@/lib/db";
import { createCompany } from "@/lib/domain/company";
import { readTable } from "@/lib/domain/import";
import { ownEstimate, ownPriceInfo, ownPriceWorkbook, parseOwnPrices, replaceOwnPrices } from "@/lib/market/own-prices";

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
});
