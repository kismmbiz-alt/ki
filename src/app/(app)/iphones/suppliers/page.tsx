import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { Card, dt, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { kopToInput } from "@/lib/money";
import { loadConfig, scheduleText } from "@/lib/iphones/domain";
import { IphoneTabs } from "../tabs";
import { createSupplierAction, deleteSupplierAction, manualPriceAction, refreshSupplierAction, updateSupplierAction } from "../actions";

/** Поставщики iPhone. Настоящее название и ссылку видит только руководитель; менеджеры — только псевдоним. */
export default async function IphoneSuppliersPage() {
  const ctx = await requirePermission("iphonesAdmin");
  const cfg = await loadConfig(ctx.company.id);
  const hidden = !!ctx.support; // в режиме поддержки площадки источники компании не показываем
  const [suppliers, acc] = await Promise.all([
    ctx.db.iphoneSupplier.findMany({ orderBy: [{ sort: "asc" }, { createdAt: "asc" }] }),
    ctx.db.tgAccount.findFirst({ select: { status: true } }),
  ]);
  const ready = acc?.status === "READY";

  return (
    <>
      <PageHeader title="Новые iPhone · поставщики" />
      <IphoneTabs user={ctx.user} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">
            🔒 Менеджеры видят поставщика только под псевдонимом («Поставщик 1»). Название, ссылку и закупочные цены видите только вы и те, кому вы дадите право
            «Поставщики, закупочные цены…» в должностях.
          </p>
          {!ready && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Аккаунт Telegram не подключён: CRM читает только открытую веб-версию каналов, а часть постов Telegram там не показывает.{" "}
              <Link href="/iphones/telegram" className="font-medium underline">
                Подключить аккаунт
              </Link>
            </p>
          )}
          {suppliers.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">Поставщиков пока нет. Добавьте первого справа.</div>
          )}
          {suppliers.map((s) => (
            <Card
              key={s.id}
              title={
                <span>
                  {s.alias}
                  {!hidden && s.name && <span className="font-normal text-slate-500"> · {s.name}</span>}
                  {!s.isActive && <span className="ml-2 text-xs text-slate-400">(выключен)</span>}
                </span>
              }
              actions={
                s.url ? (
                  <Form action={refreshSupplierAction} resetOnOk={false}>
                    <input type="hidden" name="id" value={s.id} />
                    <Submit variant="secondary">Обновить сейчас</Submit>
                  </Form>
                ) : null
              }
            >
              <div className="mb-3 text-xs text-slate-500">
                Позиций в прайсе: <b>{s.lastFound}</b>
                {s.lastUpdatedAt && <> · загружен {dt(s.lastUpdatedAt)}</>}
                {s.url && s.lastCheckedAt && <> · проверен {dt(s.lastCheckedAt)}, дальше сам {scheduleText(cfg)}</>}
                {s.postIds.length > 0 && <> · постов с прайсом: {s.postIds.length}</>}
              </div>
              {s.lastError && <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">Ошибка: {s.lastError}</p>}
              <Form action={updateSupplierAction} className="grid gap-2 sm:grid-cols-2" resetOnOk={false}>
                <input type="hidden" name="id" value={s.id} />
                <Field label="Псевдоним (видят менеджеры)">
                  <Input name="alias" defaultValue={s.alias} required />
                </Field>
                <Field label="Настоящее название (только для вас)">
                  {hidden ? <Input disabled value="скрыто в режиме поддержки" /> : <Input name="name" defaultValue={s.name} />}
                </Field>
                <Field label="Ссылка на Telegram-канал" hint="пусто — прайс вставляется вручную">
                  {hidden ? <Input disabled value="скрыто" /> : <Input name="url" defaultValue={s.url} placeholder="https://t.me/канал" />}
                </Field>
                <Field label="Доп. расход у этого поставщика, ₽" hint="например, доставка от него за 1 телефон">
                  <Input name="extraCost" inputMode="decimal" defaultValue={kopToInput(s.extraCost)} />
                </Field>
                <Field label="Состояние">
                  <Select name="isActive" defaultValue={s.isActive ? "1" : "0"}>
                    <option value="1">Включён</option>
                    <option value="0">Выключен (менеджеры не видят)</option>
                  </Select>
                </Field>
                <Field label="Порядок">
                  <Input name="sort" inputMode="numeric" defaultValue={String(s.sort)} />
                </Field>
                {!hidden && (
                  <div className="sm:col-span-2">
                    <Submit variant="secondary">Сохранить</Submit>
                  </div>
                )}
              </Form>
              {!hidden && (
                <>
                  <details className="mt-3">
                    <summary className="cursor-pointer text-sm font-medium text-blue-600">Вставить прайс вручную</summary>
                    <Form action={manualPriceAction} className="mt-2 space-y-2">
                      <input type="hidden" name="id" value={s.id} />
                      <Textarea name="text" rows={8} placeholder="Скопируйте пост с ценами из Telegram целиком и вставьте сюда" required />
                      <Submit variant="secondary">Загрузить прайс</Submit>
                    </Form>
                  </details>
                  {s.url && (
                    <Form action={refreshSupplierAction} className="mt-2" resetOnOk={false}>
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="scan" value="1" />
                      <Submit variant="secondary">Заново найти посты с прайсом в канале</Submit>
                    </Form>
                  )}
                  {s.lastSkipped && (
                    <details className="mt-3">
                      <summary className="cursor-pointer text-sm text-amber-700">Строки, которые не разобрали ({s.lastSkipped.split("\n").length})</summary>
                      <pre className="mt-2 max-h-60 overflow-auto rounded-md bg-slate-50 p-2 text-xs whitespace-pre-wrap text-slate-600">{s.lastSkipped}</pre>
                    </details>
                  )}
                  <Form action={deleteSupplierAction} className="mt-3" resetOnOk={false}>
                    <input type="hidden" name="id" value={s.id} />
                    <Submit variant="danger">Удалить поставщика</Submit>
                  </Form>
                </>
              )}
            </Card>
          ))}
        </div>
        {!hidden && (
          <Card title="Новый поставщик">
            <Form action={createSupplierAction} className="space-y-3">
              <Field label="Ссылка на Telegram-канал" hint="например https://t.me/канал или @канал; можно оставить пустым и вставлять прайс вручную">
                <Input name="url" placeholder="https://t.me/канал" />
              </Field>
              <Field label="Настоящее название (только для вас)">
                <Input name="name" />
              </Field>
              <Field label="Псевдоним для менеджеров" hint={`пусто — «Поставщик ${suppliers.length + 1}»`}>
                <Input name="alias" />
              </Field>
              <Field label="Доп. расход у этого поставщика, ₽">
                <Input name="extraCost" inputMode="decimal" />
              </Field>
              <Submit>Добавить и загрузить прайс</Submit>
            </Form>
          </Card>
        )}
      </div>
    </>
  );
}
