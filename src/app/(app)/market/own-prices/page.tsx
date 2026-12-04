import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { Card, dt, PageHeader } from "@/components/ui";
import { CONDITION_LABEL, CONDITIONS, IPHONE_MODELS, isCondition, MEMORY_OPTIONS, memoryLabel } from "@/lib/market/device";
import { canEditOwnPrices, listOwnPrices, ownConditionLabel, ownPriceInfo } from "@/lib/market/own-prices";
import { rub } from "@/lib/money";
import { MarketTabs } from "../tabs";
import { OwnPriceUpload } from "../own-price-upload";
import { AddOwnPrice, OwnPriceRow } from "./rows";

type SP = { model?: string; mem?: string; cond?: string };

/** «Наша оценка»: весь прайс с ручной правкой цен и добавлением моделей. */
export default async function OwnPricesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await requirePermission("buyback");
  const t = { db: ctx.db, companyId: ctx.company.id };
  const edit = canEditOwnPrices(ctx.user);
  const model = sp.model && (IPHONE_MODELS as readonly string[]).includes(sp.model) ? sp.model : null;
  const mem = sp.mem && MEMORY_OPTIONS.includes(Number(sp.mem)) ? Number(sp.mem) : null;
  const cond = isCondition(sp.cond) ? sp.cond : null;

  const [rows, info, users] = await Promise.all([
    listOwnPrices(t, { model, memoryGb: mem }),
    ownPriceInfo(t),
    ctx.db.user.findMany({ select: { id: true, name: true } }),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const conditions = [{ value: "", label: "Любое" }, ...CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABEL[c] }))];
  const back = model && mem ? `/market?model=${encodeURIComponent(model)}&mem=${mem}${cond ? `&cond=${cond}` : ""}` : "/market";

  return (
    <>
      <PageHeader title="Рынок · наша оценка" back={back} />
      <MarketTabs user={ctx.user} />

      <div className="space-y-4">
        {edit && (
          <Card title="Добавить модель или поменять цену">
            <AddOwnPrice
              models={IPHONE_MODELS}
              memories={MEMORY_OPTIONS.map((g) => ({ value: g, label: memoryLabel(g) }))}
              conditions={conditions}
              initial={{ model: model ?? undefined, memoryGb: mem ?? undefined, condition: cond ?? "" }}
            />
            <p className="mt-2 text-xs text-slate-500">
              Если такая модель, память и состояние уже есть в прайсе — цены просто обновятся. «Любое» состояние — одна цена на все состояния, если отдельной строки нет.
            </p>
          </Card>
        )}

        <Card
          title={`Прайс${model ? `: ${model}${mem ? ` ${memoryLabel(mem)}` : ""}` : ""}`}
          actions={
            <form className="flex flex-wrap items-center gap-2 text-sm">
              <select name="model" defaultValue={model ?? ""} className="rounded-md border border-slate-200 bg-[var(--field)] px-2 py-1">
                <option value="">Все модели</option>
                {IPHONE_MODELS.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <select name="mem" defaultValue={mem ?? ""} className="rounded-md border border-slate-200 bg-[var(--field)] px-2 py-1">
                <option value="">Любая память</option>
                {MEMORY_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {memoryLabel(g)}
                  </option>
                ))}
              </select>
              <button className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-700 hover:bg-slate-200">Показать</button>
              {(model || mem) && (
                <Link href="/market/own-prices" className="text-blue-700 hover:underline">
                  сбросить
                </Link>
              )}
            </form>
          }
        >
          {rows.length === 0 ? (
            <p className="text-sm text-slate-600">
              {model || mem ? "По этому фильтру в прайсе ничего нет." : "Прайс пуст."} {edit ? "Добавьте модель вручную выше или загрузите Excel ниже." : "Попросите управляющего или администратора добавить цены."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th className="px-2 py-1 font-medium">Модель · состояние</th>
                    <th className="px-2 py-1 font-medium">Цена выкупа, ₽</th>
                    <th className="px-2 py-1 font-medium">Цена продажи, ₽</th>
                    <th className="px-2 py-1 font-medium">Комментарий</th>
                    <th className="px-2 py-1 font-medium">Откуда</th>
                    {edit && <th className="px-2 py-1" />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const highlight = !!model && r.model === model && r.memoryGb === mem && (cond ? r.condition === cond : true);
                    const who = r.updatedById ? userName.get(r.updatedById) : null;
                    const edited = r.manual ? `${dt(r.updatedAt)}${who ? `, ${who}` : ""}` : dt(r.createdAt);
                    return edit ? (
                      <OwnPriceRow
                        key={`${r.id}-${r.updatedAt.getTime()}`}
                        r={{
                          id: r.id,
                          model: r.model,
                          memoryGb: r.memoryGb,
                          condition: r.condition,
                          title: `${r.model} ${memoryLabel(r.memoryGb)}`,
                          conditionLabel: ownConditionLabel(r.condition),
                          buyPrice: r.buyPrice,
                          marketPrice: r.marketPrice,
                          note: r.note,
                          manual: r.manual,
                          edited,
                          highlight,
                        }}
                      />
                    ) : (
                      <tr key={r.id} className={`border-t border-slate-100 ${highlight ? "bg-blue-50" : ""}`}>
                        <td className="px-2 py-2">
                          <div className="font-medium">
                            {r.model} {memoryLabel(r.memoryGb)}
                          </div>
                          <div className="text-xs text-slate-500">{ownConditionLabel(r.condition)}</div>
                        </td>
                        <td className="px-2 py-2 font-semibold text-blue-700">{r.buyPrice !== null ? rub(r.buyPrice) : "—"}</td>
                        <td className="px-2 py-2">{r.marketPrice !== null ? rub(r.marketPrice) : "—"}</td>
                        <td className="px-2 py-2 text-slate-600">{r.note}</td>
                        <td className="px-2 py-2 text-xs text-slate-500">{r.manual ? "вручную" : "из Excel"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {edit && (
          <Card title="Excel">
            <p className="text-xs text-slate-500">
              {info.count ? `В прайсе ${info.count} строк` : "Прайс пуст"}
              {info.uploadedAt && `, Excel загружен ${dt(info.uploadedAt)}`}
              {info.manual ? `, ручных правок: ${info.manual}` : ""}. При новой загрузке Excel ручные правки сохраняются, если этой модели (с той же памятью и состоянием) нет в файле.
              Если есть — побеждает файл, и CRM напишет, какие правки он заменил. Проще всего: «Скачать текущий прайс» — в нём уже есть все ручные правки.
            </p>
            <OwnPriceUpload hasPrices={info.count > 0} />
          </Card>
        )}
      </div>
    </>
  );
}
