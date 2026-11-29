import { describe, expect, it } from "vitest";
import { salaryOverride, salaryNote } from "@/lib/domain/groups";
import { splitByOverride, type RuleInput } from "@/lib/domain/salary";

const groups = [
  { id: "a", name: "Телефоны б/у", parentId: null, salaryPercent: 200, salaryFixed: 20000 },
  { id: "b", name: "iPhone", parentId: "a", salaryPercent: null, salaryFixed: null },
  { id: "c", name: "Чехлы", parentId: null, salaryPercent: null, salaryFixed: null },
];
const rule: RuleInput = { kind: "SALE", base: "REVENUE", percent: 500, fixed: 0, minBase: 0, maxAmount: null, locationId: null, orderType: null, includeWorks: true, includeParts: true, subtractNegative: true };

describe("зарплата по группе", () => {
  it("подгруппа наследует правило родителя, товар важнее группы", () => {
    expect(salaryOverride({ name: "iPhone 12", groupId: "b", salaryPercent: null, salaryFixed: null }, groups)).toMatchObject({ percent: 200, fixed: 20000 });
    expect(salaryOverride({ name: "Чехол", groupId: "c", salaryPercent: null, salaryFixed: null }, groups)).toBeNull();
    expect(salaryOverride({ name: "X", groupId: "b", salaryPercent: 100, salaryFixed: null }, groups)).toMatchObject({ percent: 100, fixed: 0 });
    expect(salaryNote(groups[0])).toBe("2%, 200 руб");
  });
  it("позиции с правилом группы считаются отдельно, остальные — по правилу сотрудника", () => {
    const prods = new Map([
      ["p1", { name: "iPhone 12", groupId: "b", salaryPercent: null, salaryFixed: null }],
      ["p2", { name: "Чехол", groupId: "c", salaryPercent: null, salaryFixed: null }],
    ]);
    const items = [
      { kind: "PART", qty: 1, price: 3000000, cost: 2500000, productId: "p1" },
      { kind: "PART", qty: 2, price: 50000, cost: 10000, productId: "p2" },
    ];
    const r = splitByOverride(rule, items, 0, (id) => salaryOverride(prods.get(id!), groups));
    // 2% от 30 000 = 600 руб + 200 руб фикс
    expect(r.amount).toBe(60000 + 20000);
    expect(r.rest).toHaveLength(1);
    expect(r.rest[0].productId).toBe("p2");
  });
});
