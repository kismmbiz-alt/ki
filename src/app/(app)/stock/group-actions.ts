"use server";

// Группы товаров как в LiveSklad: создание из любого места (окно «Новая группа», «Создать группу» в выпадающем списке),
// «Настройки группы» (название, вложенность, зарплата), удаление.

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth";
import { toKop } from "@/lib/money";
import { canNest } from "@/lib/domain/groups";

export type GroupInput = { id?: string | null; name: string; parentId?: string | null; salaryPercent?: string | null; salaryFixed?: string | null };
export type GroupResult = { id?: string; error?: string };

const PATHS = ["/stock", "/sales", "/reports/products", "/stock/docs/new"];
const refresh = () => PATHS.forEach((p) => revalidatePath(p));

export async function saveGroup(input: GroupInput): Promise<GroupResult> {
  try {
    const ctx = await requirePermission("stockDocs");
    const name = input.name.trim().slice(0, 100);
    if (!name) return { error: "Укажите название группы" };
    const parentId = input.parentId || null;
    const all = await ctx.db.productGroup.findMany({ select: { id: true, name: true, parentId: true } });
    if (parentId && !all.some((g) => g.id === parentId)) return { error: "Группа для вложения не найдена" };
    const id = input.id || null;
    if (id && !all.some((g) => g.id === id)) return { error: "Группа не найдена" };
    if (id && !canNest(all, id, parentId)) return { error: "Нельзя вложить группу саму в себя или в свою подгруппу" };
    if (all.some((g) => g.id !== id && (g.parentId ?? null) === parentId && g.name.toLowerCase() === name.toLowerCase())) return { error: "Группа с таким названием здесь уже есть" };
    const salary =
      input.salaryPercent === undefined && input.salaryFixed === undefined
        ? {}
        : {
            salaryPercent: input.salaryPercent != null && input.salaryPercent !== "" ? toKop(input.salaryPercent) : null,
            salaryFixed: input.salaryFixed != null && input.salaryFixed !== "" ? toKop(input.salaryFixed) : null,
          };
    if (salary.salaryPercent != null && (salary.salaryPercent < 0 || salary.salaryPercent > 10000)) return { error: "Процент — от 0 до 100" };
    if (salary.salaryFixed != null && salary.salaryFixed < 0) return { error: "Сумма не может быть меньше нуля" };
    const g = id
      ? await ctx.db.productGroup.update({ where: { id }, data: { name, parentId, ...salary } })
      : await ctx.db.productGroup.create({ data: { companyId: ctx.company.id, name, parentId, ...salary } });
    refresh();
    return { id: g.id };
  } catch (e) {
    return { error: e instanceof Error && e.message.length < 200 ? e.message : "Не удалось сохранить группу" };
  }
}

/** Удалить группу: её товары и подгруппы переходят в группу уровнем выше (или «Без группы»). */
export async function deleteGroup(id: string): Promise<GroupResult> {
  try {
    const ctx = await requirePermission("stockDocs");
    const g = await ctx.db.productGroup.findUnique({ where: { id } });
    if (!g) return { error: "Группа не найдена" };
    await ctx.db.product.updateMany({ where: { groupId: id }, data: { groupId: g.parentId } });
    await ctx.db.productGroup.updateMany({ where: { parentId: id }, data: { parentId: g.parentId } });
    await ctx.db.productGroup.delete({ where: { id } });
    refresh();
    return { id: g.parentId ?? undefined };
  } catch (e) {
    return { error: e instanceof Error && e.message.length < 200 ? e.message : "Не удалось удалить группу" };
  }
}
