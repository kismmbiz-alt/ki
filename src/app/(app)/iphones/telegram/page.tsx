import { requirePermission } from "@/lib/auth";
import { Card, dt, Field, Input, PageHeader } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { hasSecret } from "@/lib/crypto";
import { loadConfig, scheduleText } from "@/lib/iphones/domain";
import { IphoneTabs } from "../tabs";
import { tgCodeAction, tgLogoutAction, tgPasswordAction, tgStartAction } from "../actions";

/** Подключение аккаунта Telegram, через который CRM читает посты поставщиков (в том числе скрытые в веб-версии). */
export default async function IphoneTelegramPage() {
  const ctx = await requirePermission("iphonesAdmin");
  const cfg = await loadConfig(ctx.company.id);
  const acc = await ctx.db.tgAccount.findFirst({ select: { status: true, phone: true, userName: true, lastError: true, updatedAt: true } });
  const status = acc?.status ?? "NONE";
  const masked = acc?.phone ? acc.phone.replace(/^(\+?\d{1,2})\d+(\d{2})$/, "$1•••••••$2") : "";

  return (
    <>
      <PageHeader title="Новые iPhone · Telegram" />
      <IphoneTabs user={ctx.user} />
      {ctx.support ? (
        <div className="card p-6 text-sm text-slate-500">В режиме поддержки этот раздел недоступен.</div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {status === "READY" && (
              <Card title="Аккаунт подключён">
                <p className="text-sm text-slate-700">
                  ✅ CRM читает каналы поставщиков как аккаунт <b>{acc!.userName || masked}</b> ({masked}). Прайсы обновляются сами: {scheduleText(cfg)}.
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Ключи и вход хранятся на сервере в зашифрованном виде. Если отключить аккаунт здесь или завершить сеанс «CRM» в настройках Telegram (Устройства), CRM
                  перестанет читать каналы.
                </p>
                <Form action={tgLogoutAction} className="mt-3" resetOnOk={false}>
                  <Submit variant="danger">Отключить аккаунт</Submit>
                </Form>
              </Card>
            )}
            {status === "ERROR" && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                {acc!.lastError ?? "Вход в Telegram сброшен"} ({dt(acc!.updatedAt)}). Пока не войдёте заново, CRM читает только открытые посты.
              </p>
            )}
            {status === "CODE" && (
              <Card title="Шаг 2. Код из Telegram">
                <p className="mb-3 text-sm text-slate-600">Telegram прислал код на {masked} (в приложение Telegram или по SMS). Введите его здесь.</p>
                <Form action={tgCodeAction} className="flex flex-wrap items-end gap-2" resetOnOk={false}>
                  <Field label="Код">
                    <Input name="code" inputMode="numeric" autoComplete="one-time-code" required className="w-40" />
                  </Field>
                  <Submit>Войти</Submit>
                </Form>
              </Card>
            )}
            {status === "PASSWORD" && (
              <Card title="Шаг 3. Облачный пароль">
                <p className="mb-3 text-sm text-slate-600">На аккаунте включена двухэтапная проверка. Введите облачный пароль Telegram — CRM его не сохраняет.</p>
                <Form action={tgPasswordAction} className="flex flex-wrap items-end gap-2" resetOnOk={false}>
                  <Field label="Облачный пароль">
                    <Input name="password" type="password" autoComplete="off" required className="w-60" />
                  </Field>
                  <Submit>Войти</Submit>
                </Form>
              </Card>
            )}
            {status !== "READY" && (
              <Card title={status === "CODE" || status === "PASSWORD" ? "Начать заново" : "Шаг 1. Ключ приложения и номер"}>
                {!hasSecret() && (
                  <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Сначала обновите сервер — команда обновления создаст ключ шифрования.</p>
                )}
                <Form action={tgStartAction} className="grid gap-3 sm:grid-cols-2" resetOnOk={false}>
                  <Field label="api_id" hint="число с my.telegram.org">
                    <Input name="apiId" inputMode="numeric" autoComplete="off" required />
                  </Field>
                  <Field label="api_hash" hint="32 символа с my.telegram.org">
                    <Input name="apiHash" autoComplete="off" required />
                  </Field>
                  <Field label="Номер телефона запасного аккаунта" hint="+79991234567">
                    <Input name="phone" inputMode="tel" autoComplete="off" required />
                  </Field>
                  <div className="flex items-end">
                    <Submit>Получить код</Submit>
                  </div>
                </Form>
              </Card>
            )}
          </div>
          <Card title="Как подключить">
            <ol className="list-decimal space-y-2 pl-4 text-sm text-slate-700">
              <li>Заведите отдельный аккаунт Telegram на запасной номер (не на свой основной).</li>
              <li>С этого аккаунта подпишитесь на каналы поставщиков.</li>
              <li>
                На компьютере откройте <b>my.telegram.org</b>, войдите с запасным номером (код придёт в Telegram), нажмите <b>API development tools</b>.
              </li>
              <li>
                Заполните «App title» (например, <i>Prices</i>) и «Short name» (<i>prices</i>), Platform — <i>Desktop</i>, нажмите <b>Create application</b>.
              </li>
              <li>
                Скопируйте <b>App api_id</b> и <b>App api_hash</b> в поля слева, введите номер и нажмите «Получить код».
              </li>
              <li>Введите код, который пришлёт Telegram. Готово — дальше всё само.</li>
            </ol>
            <p className="mt-3 text-xs text-slate-500">Никому не пересылайте api_hash и коды — вводите их только здесь. Видите этот раздел только вы.</p>
          </Card>
        </div>
      )}
    </>
  );
}
