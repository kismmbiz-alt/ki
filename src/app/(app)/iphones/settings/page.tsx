import { requirePermission } from "@/lib/auth";
import { Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { kopToInput, rub } from "@/lib/money";
import { calcPrice } from "@/lib/iphones/config";
import { loadConfig } from "@/lib/iphones/domain";
import { IphoneTabs } from "../tabs";
import { saveConfigAction } from "../actions";

const pctIn = (v: number) => String(v / 100);
const zoneLabel = (z: string) => (z === "Asia/Yekaterinburg" ? "екатеринбургское" : z === "Europe/Moscow" ? "московское" : `по поясу ${z}`);
const th = "px-2 py-1.5 text-left text-xs font-medium text-slate-500";
const td = "px-2 py-1.5 align-top";

/** Руководитель: наценка (ступенями по цене), расходы на каждый телефон, плюшки и минимальная прибыль. */
export default async function IphoneSettingsPage() {
  const ctx = await requirePermission("iphonesAdmin");
  const cfg = await loadConfig(ctx.company.id);
  const tiers = [...cfg.tiers, { from: 0, pct: 0, fixed: 0, _new: true }, { from: 0, pct: 0, fixed: 0, _new: true }];
  const expenses = [...cfg.expenses, ...[1, 2, 3].map(() => ({ id: "", name: "", kind: "fixed" as const, value: 0 }))];
  const extras = [...cfg.extras, ...[1, 2, 3, 4].map(() => ({ id: "", name: "", cost: 0, active: true }))];
  const examples = [6000000, 9000000, 12000000].map((cost) => ({ cost, c: calcPrice(cfg, cost) }));

  return (
    <>
      <PageHeader title="Новые iPhone · наценка и плюшки" />
      <IphoneTabs user={ctx.user} />
      <Form action={saveConfigAction} resetOnOk={false} className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Наценка">
            <p className="mb-3 text-sm text-slate-600">
              Сколько добавляем к себестоимости. Можно сделать ступени: например, до 80 000 ₽ — +5 000 ₽, от 80 000 ₽ — +7 000 ₽. Можно процент, сумму или и то и другое.
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Закупка от, ₽</th>
                  <th className={th}>Наценка, %</th>
                  <th className={th}>Наценка, ₽</th>
                  <th className={th}>Удалить</th>
                </tr>
              </thead>
              <tbody>
                {tiers.map((x, i) => (
                  <tr key={i}>
                    <td className={td}>
                      <input type="hidden" name={`tier.${i}.present`} value="1" />
                      <Input name={`tier.${i}.from`} inputMode="decimal" defaultValue={"_new" in x ? "" : kopToInput(x.from)} placeholder={"_new" in x ? "новая ступень" : ""} />
                    </td>
                    <td className={td}>
                      <Input name={`tier.${i}.pct`} inputMode="decimal" defaultValue={"_new" in x ? "" : pctIn(x.pct)} />
                    </td>
                    <td className={td}>
                      <Input name={`tier.${i}.fixed`} inputMode="decimal" defaultValue={"_new" in x ? "" : kopToInput(x.fixed)} />
                    </td>
                    <td className={`${td} text-center`}>{!("_new" in x) && i > 0 && <input type="checkbox" name={`tier.${i}.del`} value="1" className="mt-2.5" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-400">Пустые новые строки не сохраняются, если все поля пустые.</p>
          </Card>

          <Card title="Расходы на каждый телефон">
            <p className="mb-3 text-sm text-slate-600">Страхование, доставка, упаковка, эквайринг — всё, что тратим на каждый проданный телефон. Сумма в рублях или процент от закупки.</p>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Название</th>
                  <th className={th}>Как считать</th>
                  <th className={th}>Сколько</th>
                  <th className={th}>Удалить</th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((e, i) => (
                  <tr key={i}>
                    <td className={td}>
                      <input type="hidden" name={`exp.${i}.present`} value="1" />
                      <input type="hidden" name={`exp.${i}.id`} value={e.id} />
                      <Input name={`exp.${i}.name`} defaultValue={e.name} placeholder={e.id ? "" : "например, Эквайринг"} />
                    </td>
                    <td className={td}>
                      <Select name={`exp.${i}.kind`} defaultValue={e.kind}>
                        <option value="fixed">₽ за телефон</option>
                        <option value="percent">% от закупки</option>
                      </Select>
                    </td>
                    <td className={td}>
                      <Input name={`exp.${i}.value`} inputMode="decimal" defaultValue={e.id ? (e.kind === "percent" ? pctIn(e.value) : kopToInput(e.value)) : ""} />
                    </td>
                    <td className={`${td} text-center`}>{e.id && <input type="checkbox" name={`exp.${i}.del`} value="1" className="mt-2.5" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card title="Плюшки в комплект">
            <p className="mb-3 text-sm text-slate-600">
              Что менеджер может положить клиенту в подарок, и сколько это стоит нам. Менеджер не видит суммы — только «можно» или «уйдём в минус».
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Плюшка</th>
                  <th className={th}>Стоит нам, ₽</th>
                  <th className={th}>Включена</th>
                  <th className={th}>Удалить</th>
                </tr>
              </thead>
              <tbody>
                {extras.map((e, i) => (
                  <tr key={i}>
                    <td className={td}>
                      <input type="hidden" name={`extra.${i}.present`} value="1" />
                      <input type="hidden" name={`extra.${i}.id`} value={e.id} />
                      <Input name={`extra.${i}.name`} defaultValue={e.name} placeholder={e.id ? "" : "например, Гарантия +3 месяца"} />
                    </td>
                    <td className={td}>
                      <Input name={`extra.${i}.cost`} inputMode="decimal" defaultValue={e.id ? kopToInput(e.cost) : ""} />
                    </td>
                    <td className={td}>
                      <Select name={`extra.${i}.active`} defaultValue={e.active ? "1" : "0"}>
                        <option value="1">Да</option>
                        <option value="0">Нет</option>
                      </Select>
                    </td>
                    <td className={`${td} text-center`}>{e.id && <input type="checkbox" name={`extra.${i}.del`} value="1" className="mt-2.5" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Защита от минуса">
            <div className="space-y-3">
              <Field label="Минимальная прибыль с телефона, ₽" hint="ниже неё не опускаемся ни ценой, ни плюшками">
                <Input name="minProfit" inputMode="decimal" defaultValue={kopToInput(cfg.minProfit)} />
              </Field>
              <Field label="Округлять цену клиенту вверх до, ₽" hint="например, 500 — цена будет 112 500, а не 112 380">
                <Input name="roundTo" inputMode="decimal" defaultValue={kopToInput(cfg.roundTo)} />
              </Field>
              <Submit>Сохранить всё</Submit>
            </div>
          </Card>
          <Card title="Обновление прайса">
            <div className="space-y-3">
              <Field label="Во сколько обновлять каждый день" hint="например, 14:00 или 10:00, 14:00. Пусто — каждые 5 минут">
                <Input name="refreshAt" placeholder="14:00" defaultValue={cfg.refreshAt.join(", ")} />
              </Field>
              <p className="text-xs text-slate-500">
                Время {zoneLabel(cfg.timeZone)}. Цены у менеджеров меняются только в это время, весь день прайс одинаковый. Обновить сразу можно
                кнопкой у поставщика.
              </p>
              <Submit>Сохранить всё</Submit>
            </div>
          </Card>
          <Card title="Пример расчёта">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-1 text-left">Закупка</th>
                  <th className="py-1 text-right">Расходы</th>
                  <th className="py-1 text-right">Клиенту</th>
                  <th className="py-1 text-right">На плюшки</th>
                </tr>
              </thead>
              <tbody>
                {examples.map(({ cost, c }) => (
                  <tr key={cost}>
                    <td className="py-1">{rub(cost)}</td>
                    <td className="py-1 text-right">{rub(c.expenses)}</td>
                    <td className="py-1 text-right font-semibold">{rub(c.price)}</td>
                    <td className="py-1 text-right text-green-700">{rub(Math.max(0, c.budget))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-400">Пересчитывается после сохранения. Доставка конкретного поставщика задаётся на вкладке «Поставщики».</p>
          </Card>
        </div>
      </Form>
    </>
  );
}
