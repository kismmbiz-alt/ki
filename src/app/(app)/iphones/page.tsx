import Link from "next/link";
import { redirect } from "next/navigation";
import { can, requireUser } from "@/lib/auth";
import { Card, dt, PageHeader } from "@/components/ui";
import { rub } from "@/lib/money";
import { priceItem, priceList, STALE_HOURS, type AdminRow, type ManagerRow } from "@/lib/iphones/domain";
import { extrasState } from "@/lib/iphones/config";
import { IphoneTabs } from "./tabs";
import { IphoneGuide } from "./guide";
import { countryTips, esimOnly, noteInfo, regionLabel } from "@/lib/iphones/guide";

type SP = Promise<{ s?: string; q?: string; item?: string; x?: string }>;

/**
 * «Новые iPhone»: цена для клиента по прайсам поставщиков.
 * Менеджер видит только псевдоним поставщика, цену клиенту и какие плюшки можно отдать.
 * Закупку, прибыль и настоящий источник видит только руководитель (право iphonesAdmin).
 */
export default async function IphonesPage({ searchParams }: { searchParams: SP }) {
  const ctx = await requireUser();
  if (!can(ctx.user, "iphones") && !can(ctx.user, "iphonesAdmin")) redirect("/dashboard");
  const admin = can(ctx.user, "iphonesAdmin");
  const sp = await searchParams;
  const t = { db: ctx.db, companyId: ctx.company.id };
  const first = await ctx.db.iphoneSupplier.findFirst({ where: { isActive: true }, orderBy: [{ sort: "asc" }, { createdAt: "asc" }], select: { id: true } });
  const supplierId = sp.s && sp.s !== "best" ? sp.s : "best";
  const list = await priceList(t, { supplierId, q: sp.q, admin });
  const item = sp.item ? await priceItem(t, sp.item) : null;
  const chosen = (sp.x ?? "").split(",").filter(Boolean);
  const ex = item ? extrasState(item.cfg, item.calc.budget, chosen) : null;

  const href = (p: Partial<{ s: string; q: string; item: string; x: string }>) => {
    const u = new URLSearchParams();
    const v = { s: supplierId, q: sp.q ?? "", item: "", x: "", ...p };
    for (const [k, val] of Object.entries(v)) if (val && !(k === "s" && val === "best")) u.set(k, val);
    const qs = u.toString();
    return `/iphones${qs ? `?${qs}` : ""}`;
  };
  const stale = list.updatedAt && Date.now() - list.updatedAt.getTime() > STALE_HOURS * 36e5;

  // группы по модели
  const groups: { model: string; rows: (ManagerRow | AdminRow)[] }[] = [];
  for (const r of list.rows) {
    const g = groups[groups.length - 1];
    if (g && g.model === r.model) g.rows.push(r);
    else groups.push({ model: r.model, rows: [r] });
  }
  const best = supplierId === "best";

  return (
    <>
      <PageHeader title="Рынок · Новые iPhone" />
      <IphoneTabs user={ctx.user} />
      {!first && (
        <div className="card p-8 text-center text-sm text-slate-500">
          {admin ? (
            <>
              Поставщиков пока нет.{" "}
              <Link href="/iphones/suppliers" className="text-blue-600 hover:underline">
                Добавьте первого
              </Link>{" "}
              и задайте{" "}
              <Link href="/iphones/settings" className="text-blue-600 hover:underline">
                наценку и плюшки
              </Link>
              .
            </>
          ) : (
            "Прайс пока не загружен. Обратитесь к руководителю."
          )}
        </div>
      )}
      {first && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={href({ s: "best" })} className={`tab ${best ? "tab-on" : ""}`}>
                Лучшая цена
              </Link>
              {list.suppliers.map((s) => (
                <Link key={s.id} href={href({ s: s.id })} className={`tab ${supplierId === s.id ? "tab-on" : ""}`}>
                  {s.alias}
                </Link>
              ))}
            </div>
            <form action="/iphones" className="flex gap-2">
              {!best && <input type="hidden" name="s" value={supplierId} />}
              <input
                name="q"
                defaultValue={sp.q ?? ""}
                placeholder="Поиск: 17 pro 256 silver"
                className="w-full rounded-lg border border-slate-300 bg-[var(--field)] px-3 py-2 text-sm"
              />
              <button className="btn-secondary rounded-lg px-4 py-2 text-sm font-semibold">Найти</button>
            </form>
            <p className={`text-xs ${stale ? "rounded-md bg-amber-50 px-3 py-2 text-amber-800" : "text-slate-500"}`}>
              {list.updatedAt ? <>Прайс обновлён {dt(list.updatedAt)}.</> : "Прайс ещё не загружен."}
              {stale && " Цены могли измениться — перед продажей уточните у руководителя."}
              {best && " «Лучшая цена» — самая выгодная цена по каждой позиции среди всех поставщиков."}
              {" Жёлтая пометка (актив, ASIS, CPO, обменка) — телефон не новый в плёнке, что это значит — в справке ниже."}
            </p>
            <IphoneGuide />
            {groups.length === 0 && <div className="card p-6 text-center text-sm text-slate-400">Ничего не нашлось</div>}
            {groups.map((g) => (
              <div key={g.model} className="card scroll-thin overflow-x-auto">
                <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-2 text-sm font-semibold text-slate-800">{g.model}</div>
                <table className="data-table w-full text-sm">
                  <thead className="text-left text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Память</th>
                      <th className="px-3 py-2">Цвет</th>
                      <th className="px-3 py-2">Регион</th>
                      {best && <th className="px-3 py-2">Поставщик</th>}
                      {admin && <th className="px-3 py-2 text-right">Закупка</th>}
                      {admin && <th className="px-3 py-2 text-right">Прибыль</th>}
                      <th className="px-3 py-2 text-right">Цена клиенту</th>
                      <th className="px-3 py-2">Плюшки</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {g.rows.map((r) => (
                      <tr key={r.id} className={sp.item === r.id ? "bg-blue-50/60" : ""}>
                        <td className="px-3 py-2 whitespace-nowrap">{r.memory}</td>
                        <td className="px-3 py-2">
                          {r.color}
                          {r.note && <span title={noteInfo(r.note).map((n) => n.title).join(", ")} className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">{r.note}</span>}
                        </td>
                        <td className="px-3 py-2 text-xs whitespace-nowrap text-slate-500">{regionLabel(r.region)}</td>
                        {best && <td className="px-3 py-2 text-xs whitespace-nowrap text-slate-500">{r.supplier}</td>}
                        {admin && <td className="px-3 py-2 text-right whitespace-nowrap text-slate-500">{rub((r as AdminRow).cost)}</td>}
                        {admin && <td className="px-3 py-2 text-right whitespace-nowrap text-green-700">{rub((r as AdminRow).profit)}</td>}
                        <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{rub(r.price)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <Link href={href({ item: r.id })} className="text-blue-600 hover:underline">
                            {r.extrasFit ? `можно ${r.extrasFit}` : "без плюшек"} →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>

          <div className="lg:sticky lg:top-4 lg:self-start">
            {!item || !ex ? (
              <Card title="Подбор комплекта">
                <p className="text-sm text-slate-500">Нажмите «можно…» у нужного телефона — здесь будет цена для клиента и какие плюшки можно положить в подарок.</p>
              </Card>
            ) : (
              <Card title={`${item.item.model} ${item.item.memory}`}>
                <div className="text-sm text-slate-600">
                  {item.item.color}
                  {item.item.note && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">{item.item.note}</span>}
                  {item.item.region && <span className="text-slate-400"> · {regionLabel(item.item.region)}</span>}
                  <span className="text-slate-400"> · {item.item.supplier.alias}</span>
                </div>
                {(noteInfo(item.item.note).length > 0 || countryTips(item.item.region).length > 0 || esimOnly(item.item.region)) && (
                  <div className="mt-3 space-y-1.5 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {noteInfo(item.item.note).map((n) => (
                      <p key={n.note}>
                        <b>{n.title}.</b> Клиенту: «{n.say}»
                      </p>
                    ))}
                    {esimOnly(item.item.region) && <p>Только eSIM: предупредите клиента, что физическую симку не вставить.</p>}
                    {countryTips(item.item.region).map((t) => (
                      <p key={t}>{t}</p>
                    ))}
                  </div>
                )}
                <div className="mt-3 text-xs text-slate-500">Цена для клиента</div>
                <div className="text-3xl font-bold text-slate-900">{rub(item.calc.price)}</div>
                <div className="mt-4 mb-2 text-xs font-semibold tracking-wider text-slate-700 uppercase">Можно дать в комплект</div>
                {ex.items.length === 0 && <p className="text-sm text-slate-500">Руководитель ещё не добавил плюшки.</p>}
                <ul className="space-y-1.5">
                  {ex.items.map((e) => {
                    const next = e.chosen ? ex.chosen.filter((id) => id !== e.id) : [...ex.chosen, e.id];
                    return (
                      <li key={e.id}>
                        {e.fits ? (
                          <Link
                            href={href({ item: item.item.id, x: next.join(",") })}
                            scroll={false}
                            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                              e.chosen ? "border-green-500 bg-green-50 font-medium text-green-700" : "border-slate-200 hover:border-blue-400"
                            }`}
                          >
                            <span>
                              {e.chosen ? "✓ " : "+ "}
                              {e.name}
                            </span>
                            <span className="text-xs text-slate-500">{e.chosen ? "в комплекте" : "можно"}</span>
                          </Link>
                        ) : (
                          <div className="flex items-center justify-between rounded-lg border border-dashed border-slate-200 px-3 py-2 text-sm text-slate-400">
                            <span>{e.name}</span>
                            <span className="text-xs text-red-600">уйдём в минус</span>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {ex.chosen.length > 0 && (
                  <p className="mt-3 rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">
                    Клиенту: {item.item.model} {item.item.memory}{item.item.note ? ` (${item.item.note})` : ""} за {rub(item.calc.price)} и в подарок{" "}
                    {ex.items
                      .filter((e) => e.chosen)
                      .map((e) => e.name.toLowerCase())
                      .join(", ")}
                    .
                  </p>
                )}
                {admin && (
                  <div className="mt-4 space-y-0.5 border-t border-slate-200 pt-3 text-xs text-slate-500">
                    <div>Закупка: {rub(item.item.cost)}{item.item.supplier.extraCost ? ` + ${rub(item.item.supplier.extraCost)} поставщику` : ""}</div>
                    <div>Расходы: {rub(item.calc.expenses)} · себестоимость {rub(item.calc.full)}</div>
                    <div>Прибыль без плюшек: {rub(item.calc.profit)}</div>
                    <div>Останется после выбранных плюшек: {rub(ex.left + item.cfg.minProfit)}</div>
                    <div className="text-slate-400">Это видите только вы</div>
                  </div>
                )}
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}
