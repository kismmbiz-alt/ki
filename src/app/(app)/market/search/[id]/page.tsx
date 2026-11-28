import Link from "next/link";
import { notFound } from "next/navigation";
import { can, requirePermission } from "@/lib/auth";
import { Badge, Card, dt, Field, Input, PageHeader, Select } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { kopToInput, rub } from "@/lib/money";
import { PAY_LABEL } from "@/lib/domain/cash";
import { LISTING_STATUS_LABEL, SOURCE_KIND_LABEL } from "@/lib/domain/buyback";
import { placesFor } from "@/lib/domain/places";
import { CashboxField, WarehouseField } from "@/components/place-fields";
import { acceptAction, buyAction, refuseAcceptAction, rejectAction, releaseAction, takeAction } from "../../actions";
import { BuyVerdict, DeviceChips } from "@/components/market";
import { CONDITION_LABEL, isCondition, memoryLabel } from "@/lib/market/device";
import { estimate, suggestedBuyPrice } from "@/lib/market/prices";

const STATUS_COLOR = { NEW: "#2563eb", IN_WORK: "#d97706", BOUGHT: "#16a34a", REJECTED: "#64748b" };

export default async function ListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission("buyback");
  const l = await ctx.db.listing.findUnique({ where: { id }, include: { source: true, assignee: true, product: true } });
  if (!l) notFound();
  const admin = can(ctx.user, "buybackSources");
  const mine = l.status === "IN_WORK" && l.assigneeId === ctx.user.id;
  const canAct = mine || (admin && l.status !== "BOUGHT");
  const partner = ctx.user.role === "PARTNER";
  const pending = l.status === "BOUGHT" && !l.acceptedAt;
  const canAccept = pending && can(ctx.user, "stockDocs") && can(ctx.user, "cashOps");
  const productName = l.model ? `${l.model}${l.memoryGb ? ` ${memoryLabel(l.memoryGb)}` : ""} б/у` : l.title.slice(0, 80);
  const company = ctx.company;
  const est = l.model && l.memoryGb ? await estimate({ db: ctx.db, companyId: ctx.company.id }, l.model, l.memoryGb, { region: company.avitoRegion, condition: isCondition(l.condition) ? l.condition : "GOOD", color: l.color }) : null;
  const market = est?.picked.stats ?? null;
  const offer = market ? suggestedBuyPrice(market.median, company.marketMargin) : null;
  const hasIssues = l.defects.length + l.replacements.length > 0;
  const { warehouses, cashboxes } = await placesFor({ db: ctx.db, companyId: ctx.company.id }, ctx.location?.id, ctx.user);

  return (
    <>
      <PageHeader title={l.title} back="/market/search">
        <Badge color={STATUS_COLOR[l.status]}>{LISTING_STATUS_LABEL[l.status]}</Badge>
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Объявление" className="lg:col-span-2">
          <div className="flex flex-col gap-4 sm:flex-row">
            {l.photoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={l.photoUrl} alt="" className="max-h-64 rounded-md object-contain sm:w-64" referrerPolicy="no-referrer" />
            )}
            <div className="min-w-0 flex-1 space-y-2 text-sm">
              <div className="text-lg font-semibold">{l.price ? `Просят ${rub(l.price)}` : "Цена не указана"}</div>
              <DeviceChips d={l} />
              <p className="whitespace-pre-wrap text-slate-700">{l.text || "Без описания"}</p>
              <div className="text-xs text-slate-500">
                {l.source ? `${SOURCE_KIND_LABEL[l.source.kind]} · ${l.source.name}` : "Добавлено вручную"} · {dt(l.postedAt ?? l.createdAt)}
              </div>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-block text-blue-600 hover:underline">
                Открыть объявление и написать продавцу ↗
              </a>
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <Card title="Оценка">
            <BuyVerdict market={market} margin={company.marketMargin} asked={l.price} hasIssues={hasIssues} />
            {market && (
              <p className="mt-2 text-xs text-slate-500">
                Рыночная цена в состоянии «{CONDITION_LABEL[est!.condition]}»: {rub(market.low)} – {rub(market.high)}
                {est!.picked.derived ? " (пересчитано от других состояний)" : ` (${market.count} объявл.)`}
              </p>
            )}
            {l.model && l.memoryGb && (
              <Link href={`/market?model=${encodeURIComponent(l.model)}&mem=${l.memoryGb}&cond=${l.condition ?? "GOOD"}${l.color ? `&color=${encodeURIComponent(l.color)}` : ""}`} className="mt-2 inline-block text-sm text-blue-600 hover:underline">
                Подробная оценка и график →
              </Link>
            )}
          </Card>
          {l.status === "NEW" && (
            <Card title="Свободно">
              <p className="mb-3 text-sm text-slate-600">Возьмите объявление, чтобы другие сотрудники не звонили этому продавцу.</p>
              <Form action={takeAction} resetOnOk={false}>
                <input type="hidden" name="id" value={l.id} />
                <Submit>Беру в работу</Submit>
              </Form>
            </Card>
          )}

          {l.status !== "NEW" && l.assignee && (
            <Card title="Сотрудник">
              <p className="text-sm">
                {l.assignee.name}
                {l.takenAt && <span className="text-slate-500"> · взял {dt(l.takenAt)}</span>}
              </p>
              {l.status === "REJECTED" && l.rejectReason && <p className="mt-1 text-sm text-slate-500">Причина отказа: {l.rejectReason}</p>}
            </Card>
          )}

          {l.status === "BOUGHT" && (
            <Card title="Выкуплено">
              <p className="text-sm">
                {dt(l.boughtAt)} за <b>{rub(l.buyPrice)}</b>
              </p>
              {pending && <p className="mt-1 text-sm text-amber-600">Перекуп везёт технику в магазин — ждёт приёмки</p>}
              {l.acceptedAt && l.assignee?.role === "PARTNER" && <p className="mt-1 text-sm text-green-700">Принято в магазин {dt(l.acceptedAt)}</p>}
              {l.product && (
                <Link href={`/stock/${l.product.id}`} className="mt-2 inline-block text-sm text-blue-600 hover:underline">
                  На складе: {l.product.name}
                </Link>
              )}
            </Card>
          )}

          {canAct && partner && (
            <Card title="Выкупил">
              <Form action={buyAction} className="space-y-3" resetOnOk={false}>
                <input type="hidden" name="id" value={l.id} />
                <Field label="За сколько выкупили у продавца, ₽ *">
                  <Input name="buyPrice" inputMode="decimal" required defaultValue={kopToInput(offer && l.price ? Math.min(offer, l.price) : (l.price ?? offer))} />
                </Field>
                <Field label="Что за техника *">
                  <Input name="productName" required defaultValue={productName} />
                </Field>
                <p className="text-xs text-slate-500">Выкуп запишется на вас. Привезите технику в магазин: там её примут на склад, отдадут вам деньги за технику и начислят бонус.</p>
                <Submit>Записать выкуп</Submit>
              </Form>
            </Card>
          )}

          {canAct && !partner && (
            <Card title="Выкупил">
              <Form action={buyAction} className="space-y-3" resetOnOk={false}>
                <input type="hidden" name="id" value={l.id} />
                <Field label="За сколько выкупили, ₽ *">
                  <Input name="buyPrice" inputMode="decimal" required defaultValue={kopToInput(offer && l.price ? Math.min(offer, l.price) : (l.price ?? offer))} />
                </Field>
                <Field label="Название для склада *">
                  <Input name="productName" required defaultValue={productName} />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Продавать за, ₽">
                    <Input name="salePrice" inputMode="decimal" />
                  </Field>
                  <Field label="Оплата">
                    <Select name="method" defaultValue="CASH">
                      {Object.entries(PAY_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <WarehouseField warehouses={warehouses} defaultValue={warehouses.find((w) => /б\/у|бу|айфон|iphone/i.test(w.name))?.id} label="На склад" />
                  <CashboxField cashboxes={cashboxes} label="Из кассы" />
                </div>
                <p className="text-xs text-slate-500">Техника встанет на склад, сумма уйдёт расходом из кассы.</p>
                <Submit>Записать выкуп</Submit>
              </Form>
            </Card>
          )}

          {canAccept && (
            <Card title="Принять в магазин">
              <Form action={acceptAction} className="space-y-3" resetOnOk={false}>
                <input type="hidden" name="id" value={l.id} />
                <p className="text-sm">
                  Перекуп: <b>{l.assignee?.name}</b>
                </p>
                <Field label="Отдаём перекупу за технику, ₽ *">
                  <Input name="buyPrice" inputMode="decimal" required defaultValue={kopToInput(l.buyPrice)} />
                </Field>
                <Field label="Название для склада *">
                  <Input name="productName" required defaultValue={productName} />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Продавать за, ₽">
                    <Input name="salePrice" inputMode="decimal" />
                  </Field>
                  <Field label="Оплата">
                    <Select name="method" defaultValue="CASH">
                      {Object.entries(PAY_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <WarehouseField warehouses={warehouses} defaultValue={warehouses.find((w) => /б\/у|бу|айфон|iphone/i.test(w.name))?.id} label="На склад" />
                  <CashboxField cashboxes={cashboxes} label="Из кассы" />
                </div>
                <p className="text-xs text-slate-500">Техника встанет на склад с пометкой «Выкуп перекупа: {l.assignee?.name}», деньги перекупу уйдут расходом из кассы, ему начислится бонус.</p>
                <Submit>Принять технику</Submit>
              </Form>
              <Form action={refuseAcceptAction} className="mt-3 space-y-2" resetOnOk={false}>
                <input type="hidden" name="id" value={l.id} />
                <Input name="reason" placeholder="Почему не приняли: не тот телефон, дефект…" />
                <Submit variant="secondary">Не принимаем</Submit>
              </Form>
            </Card>
          )}

          {canAct && (
            <Card title="Не получилось">
              <Form action={rejectAction} className="space-y-2" resetOnOk={false}>
                <input type="hidden" name="id" value={l.id} />
                <Input name="reason" placeholder="Причина: дорого, продали, не отвечает…" />
                <Submit variant="secondary">Не подошло</Submit>
              </Form>
              {l.status !== "NEW" && (
                <Form action={releaseAction} className="mt-2" resetOnOk={false}>
                  <input type="hidden" name="id" value={l.id} />
                  <Submit variant="secondary">Вернуть в общую ленту</Submit>
                </Form>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
