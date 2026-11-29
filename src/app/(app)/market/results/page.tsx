import Link from "next/link";
import { PeriodPicker } from "@/components/period-picker";
import { can, requirePermission } from "@/lib/auth";
import { Badge, btn, Card, dOnly, Field, Input, PageHeader, Select, Stat, Table } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { CashboxField } from "@/components/place-fields";
import { PAY_LABEL } from "@/lib/domain/cash";
import { placesFor } from "@/lib/domain/places";
import { payBonusAction } from "../actions";
import { Columns, HBars } from "@/components/charts";
import { rub } from "@/lib/money";
import { parseRange } from "@/lib/period";
import { buybackResults, pendingBuybacks } from "@/lib/domain/buyback";
import { memoryLabel } from "@/lib/market/device";
import { MarketTabs } from "../tabs";

const MEDALS = ["🥇", "🥈", "🥉"];

/** Результаты выкупа: кто, что и когда выкупил, сколько заработали и какие бонусы начислены. */
export default async function ResultsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePermission("buyback");
  const { fromS, toS, from, to } = parseRange(sp);
  const t = { db: ctx.db, companyId: ctx.company.id };
  // приглашённый перекуп видит только свои выкупы и свои бонусы
  const partner = ctx.user.role === "PARTNER";
  const me = partner ? ctx.user.id : undefined;
  const [{ employees: all, items, total, bonusPercent }, pending] = await Promise.all([buybackResults(t, from, to, me), pendingBuybacks(t, me)]);
  // в таблице — те, кто выкупает или кому что-то должны; приглашённые перекупы видны всегда
  const employees = all.filter((e) => partner || e.partner || e.bought > 0 || e.pending > 0 || e.owed > 0 || e.inWork > 0);
  const ranked = employees.filter((e) => e.bought > 0);
  const canPay = !partner && can(ctx.user, "buybackSources") && can(ctx.user, "cashOps");
  const owedRows = employees.filter((e) => e.owed > 0);
  const { cashboxes } = canPay ? await placesFor(t, ctx.location?.id, ctx.user) : { cashboxes: [] };
  const canAccept = !partner && can(ctx.user, "stockDocs") && can(ctx.user, "cashOps");

  const days: { label: string; value: number; hint: string }[] = [];
  for (let d = new Date(from); d < to && days.length < 93; d = new Date(d.getTime() + 864e5)) {
    const next = new Date(d.getTime() + 864e5);
    const day = items.filter((i) => i.boughtAt >= d && i.boughtAt < next);
    const label = d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
    days.push({ label, value: day.length, hint: `${label}: ${day.length} шт. на ${rub(day.reduce((s, i) => s + i.buyPrice, 0))}` });
  }
  const bonusRule = [ctx.company.bonusFixed ? `${rub(ctx.company.bonusFixed)} за каждый выкуп` : "", bonusPercent ? `${bonusPercent}% от прибыли после продажи` : ""].filter(Boolean).join(" + ");

  return (
    <>
      <PageHeader title={partner ? "Мои выкупы" : "Рынок · результаты выкупа"}>
        <form className="flex flex-wrap gap-2">
          <PeriodPicker from={fromS} to={toS} clearable={false} />
          <button className={btn("secondary")}>Показать</button>
        </form>
      </PageHeader>
      <MarketTabs user={ctx.user} />

      {pending.length > 0 && (
        <Card title={partner ? "Везёте в магазин" : "Ждут приёмки в магазин"} className="mb-4">
          <Table head={["Выкупили", "Техника", "Перекуп", "За сколько", ""]}>
            {pending.map((l) => (
              <tr key={l.id}>
                <td className="whitespace-nowrap px-3 py-2">{dOnly(l.boughtAt)}</td>
                <td className="px-3 py-2">{l.model ? `${l.model}${l.memoryGb ? ` ${memoryLabel(l.memoryGb)}` : ""}` : l.title}</td>
                <td className="px-3 py-2">{l.assignee?.name}</td>
                <td className="px-3 py-2">{rub(l.buyPrice)}</td>
                <td className="px-3 py-2 text-right">
                  <Link href={`/market/search/${l.id}`} className={btn(canAccept ? "primary" : "secondary")}>
                    {canAccept ? "Принять" : "Открыть"}
                  </Link>
                </td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-slate-500">
            {partner ? "Когда магазин примет технику, выкуп засчитается и начислится бонус." : "Выкупы приглашённых перекупов. После приёмки техника встанет на склад с пометкой перекупа, а ему начислится бонус."}
          </p>
        </Card>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Выкуплено" value={`${total.bought} шт.`} sub={total.pending ? `продано ${total.sold} · везут ${total.pending}` : `продано ${total.sold}`} />
        <Stat label="Потрачено на выкуп" value={rub(total.spent)} />
        <Stat label="Выручка с продажи" value={rub(total.revenue)} />
        <Stat label="Прибыль" value={<span className={total.profit < 0 ? "text-red-700" : "text-green-700"}>{rub(total.profit)}</span>} />
        <Stat label={partner ? "Мои бонусы за период" : "Бонусы за период"} value={rub(total.bonus)} sub={bonusRule || "бонусы не настроены"} />
        <Stat label={partner ? "Мне к выплате" : "К выплате (всего)"} value={<span className={total.owed > 0 ? "text-amber-600" : ""}>{rub(total.owed)}</span>} sub="начислено минус выплачено, за всё время" />
      </div>

      {canPay && owedRows.length > 0 && (
        <Card title="Выплатить бонус" className="mb-4">
          <Form action={payBonusAction} className="flex flex-wrap items-end gap-2">
            <Field label="Кому">
              <Select name="userId" className="w-56">
                {owedRows.map((e) => (
                  <option key={e.userId} value={e.userId}>
                    {e.name} — {rub(e.owed)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Сумма, ₽">
              <Input name="amount" inputMode="decimal" required className="w-32" defaultValue={String(owedRows[0].owed / 100)} />
            </Field>
            <Field label="Оплата">
              <Select name="method" defaultValue="CASH" className="w-36">
                {Object.entries(PAY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <CashboxField cashboxes={cashboxes} label="Из кассы" />
            <Field label="Комментарий">
              <Input name="comment" className="w-48" />
            </Field>
            <Submit>Выплатить</Submit>
          </Form>
          <p className="mt-2 text-xs text-slate-500">Выплата запишется расходом «Бонусы за выкуп» из кассы. Больше, чем осталось к выплате, выплатить нельзя.</p>
        </Card>
      )}

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title={partner ? "Мои выкупы" : "Рейтинг: выкупы по сотрудникам"}>
          <HBars rows={ranked.map((e, i) => ({ label: `${MEDALS[i] ?? `${i + 1}.`} ${e.name}`, value: e.bought, text: `${e.bought} шт. · ${rub(e.profit)}` }))} empty="За период выкупов нет" />
        </Card>
        <Card title="Выкупы по дням">
          <Columns data={days} empty="За период выкупов нет" />
        </Card>
      </div>

      <Card title="Сотрудники" className="mb-4">
        <Table head={["Место", "Кто", "Выкуплено", "Потрачено", "Продано", "Прибыль", "Бонус за период", "Выплачено всего", "К выплате", "Сейчас в работе"]} empty="Выкупов нет">
          {employees.map((r, i) => (
            <tr key={r.userId} className={r.userId === ctx.user.id ? "bg-blue-50" : ""}>
              <td className="px-3 py-2 text-lg">{r.bought > 0 ? (MEDALS[i] ?? i + 1) : "—"}</td>
              <td className="px-3 py-2 font-medium">
                {r.name} {r.partner && <Badge color="#7c3aed">перекуп</Badge>}
              </td>
              <td className="px-3 py-2 text-lg font-semibold">
                {r.bought}
                {r.pending > 0 && <span className="ml-1 text-xs font-normal text-amber-600">+{r.pending} везёт</span>}
              </td>
              <td className="px-3 py-2">{rub(r.spent)}</td>
              <td className="px-3 py-2">{r.sold}</td>
              <td className={`px-3 py-2 ${r.profit < 0 ? "text-red-600" : "text-green-700"}`}>{rub(r.profit)}</td>
              <td className="px-3 py-2 font-semibold">{rub(r.bonus)}</td>
              <td className="px-3 py-2">{rub(r.paidAll)}</td>
              <td className={`px-3 py-2 font-semibold ${r.owed > 0 ? "text-amber-600" : "text-slate-500"}`}>{rub(r.owed)}</td>
              <td className="px-3 py-2 text-slate-500">{r.inWork}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Что выкупили">
        <Table head={["Дата", "Техника", "Кто", "Выкупили за", "Продали за", "Прибыль", "Бонус"]} empty="За период выкупов нет">
          {items.map((i) => (
            <tr key={i.id}>
              <td className="whitespace-nowrap px-3 py-2">{dOnly(i.boughtAt)}</td>
              <td className="px-3 py-2">
                <Link href={`/market/search/${i.id}`} className="hover:underline">
                  {i.model ? `${i.model}${i.memoryGb ? ` ${memoryLabel(i.memoryGb)}` : ""}` : i.title}
                </Link>
              </td>
              <td className="px-3 py-2">
                {i.userName} {i.partner && <Badge color="#7c3aed">перекуп</Badge>}
              </td>
              <td className="px-3 py-2">{rub(i.buyPrice)}</td>
              <td className="px-3 py-2">{i.sold ? rub(i.revenue) : <span className={i.accepted ? "text-slate-500" : "text-amber-600"}>{i.accepted ? "на складе" : "везут в магазин"}</span>}</td>
              <td className={`px-3 py-2 ${i.profit < 0 ? "text-red-600" : i.sold ? "text-green-700" : "text-slate-500"}`}>{i.sold ? rub(i.profit) : "—"}</td>
              <td className="px-3 py-2">{rub(i.bonus)}</td>
            </tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-slate-500">
          Здесь только выкупы через «Рынок» (сотрудники и приглашённые перекупы). Выкупы у клиентов в самом магазине оформляются через «Склад → Поступления» и сюда не входят. Бонус перекупу начисляется после приёмки техники в магазин, процент с прибыли — когда технику продали через «Продажи».
        </p>
      </Card>
    </>
  );
}
