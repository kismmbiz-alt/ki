import { COUNTRIES, NOTE_INFO, SIM_INFO } from "@/lib/iphones/guide";

/** Справка для менеджера: страны, SIM и пометки поставщика. Сворачивается, чтобы не мешать прайсу. */
export function IphoneGuide() {
  const withTips = Object.entries(COUNTRIES).filter(([, c]) => c.tip);
  return (
    <details className="card group p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-slate-800 select-none">
        Справка для консультации: страны, SIM, ASIS, CPO, восстановленные
      </summary>
      <div className="mt-4 grid gap-5 md:grid-cols-2">
        <section>
          <h3 className="mb-2 text-xs font-semibold tracking-wider text-slate-700 uppercase">Пометки поставщика</h3>
          <ul className="space-y-3">
            {NOTE_INFO.map((n) => (
              <li key={n.note}>
                <div className="font-medium text-slate-900">
                  <span className="mr-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">{n.note}</span>
                  {n.title}
                </div>
                <p className="mt-1 text-slate-600">{n.text}</p>
                <p className="mt-1 text-slate-500">
                  <span className="font-medium">Клиенту:</span> «{n.say}»
                </p>
              </li>
            ))}
            <li className="text-slate-500">Без пометки — новый телефон в заводской плёнке, не активирован.</li>
          </ul>
        </section>
        <section className="space-y-5">
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wider text-slate-700 uppercase">Сим-карты</h3>
            <ul className="space-y-2">
              {SIM_INFO.map((s) => (
                <li key={s.code}>
                  <span className="font-medium text-slate-900">{s.title}.</span> <span className="text-slate-600">{s.text}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wider text-slate-700 uppercase">Страны</h3>
            <ul className="space-y-1.5">
              {withTips.map(([code, c]) => (
                <li key={code}>
                  <span className="font-medium text-slate-900">
                    {c.name} ({code}).
                  </span>{" "}
                  <span className="text-slate-600">{c.tip}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-slate-500">
              На всех iPhone есть русский язык, App Store и все функции работают одинаково. Официальной гарантии Apple в России нет — клиенту
              действует гарантия магазина.
            </p>
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wider text-slate-700 uppercase">Как проверить</h3>
            <p className="text-slate-600">
              По серийному номеру на сайте checkcoverage.apple.com видно, активирован ли телефон и сколько осталось гарантии Apple. Покажите
              это клиенту — это снимает вопросы.
            </p>
          </div>
        </section>
      </div>
    </details>
  );
}
