import { requirePermission } from "@/lib/auth";
import { canEditOwnPrices, ownPriceWorkbook } from "@/lib/market/own-prices";

/** Шаблон Excel «Наша оценка»: с текущими ценами, если прайс уже загружен, иначе с примерами. */
export async function GET() {
  const ctx = await requirePermission("buyback");
  if (!canEditOwnPrices(ctx.user)) return new Response("Нет доступа", { status: 403 });
  const buf = await ownPriceWorkbook({ db: ctx.db, companyId: ctx.company.id });
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="nash-prais-vykupa-${new Date().toISOString().slice(0, 10)}.xlsx"; filename*=UTF-8''${encodeURIComponent("Наш прайс выкупа")}.xlsx`,
    },
  });
}
