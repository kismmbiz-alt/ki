/**
 * Разбор прайса поставщика новых iPhone из текста поста Telegram.
 *
 * Поставщики пишут строки примерно так:
 *   🇺🇸 17 Pro Max 256 Deep Blue — 112.500
 *   🇮🇳iPhone 16 128 Black eSIM -61500*
 *   iPhone 17 Pro            ← заголовок, дальше строки без модели
 *   256 Silver — 99 000
 * Цена всегда в конце строки. Флаг страны — регион. «🚗» вместо цены — в пути, пропускаем.
 */

export type ParsedIphone = {
  model: string; // iPhone 17 Pro Max
  memory: string; // 256 ГБ / 1 ТБ
  color: string;
  region: string; // US, IN… + eSIM
  cost: number; // коп.
  sortKey: number;
};

export type ParseResult = { items: ParsedIphone[]; skipped: string[] };

// \b в JS не понимает русские буквы, поэтому границы слова — через (?<![\p{L}\d]) … (?![\p{L}\d])
const OTHER_DEVICES =
  /(?<![\p{L}\d])(ipad|macbook|imac|mac\s?mini|mac\s?studio|watch|airpods?|earpods|pencil|airtag|magsafe|adapter|кабель|cable|чехол|case|galaxy|samsung|pixel|honor|xiaomi|redmi|poco|huawei|oneplus|realme|tecno|infinix|vivo|oppo|nothing|sony|playstation|dyson|jbl|яндекс|mac|m[1-6](?:\s*(?:pro|max))?)(?![\p{L}\d])/iu;

/** Флаг из двух «региональных букв» → код страны (🇺🇸 → US). */
function flagsToCodes(s: string): { text: string; codes: string[] } {
  const codes: string[] = [];
  const text = s.replace(/([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu, (_, a: string, b: string) => {
    codes.push(String.fromCharCode(a.codePointAt(0)! - 0x1f1e6 + 65, b.codePointAt(0)! - 0x1f1e6 + 65));
    return " ";
  });
  return { text, codes };
}

const stripEmoji = (s: string) =>
  s
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Цена в конце строки: 112.500 / 112 500 / 112500 / 112,5к. Возвращает рубли или null. */
function takePrice(s: string): { rest: string; rub: number } | null {
  const m = s.match(/(?:^|[\s\-—–:=])\s*(\d{1,3}(?:[.\s,]\d{3})+|\d{4,7}|\d{2,3}[.,]\d\s*[кk])\s*(?:₽|р\.?|руб\.?|rub)?\s*\**\s*$/i);
  if (!m) return null;
  const raw = m[1];
  let rub: number;
  if (/[кk]$/i.test(raw.trim())) rub = Math.round(Number(raw.replace(/[кk\s]/gi, "").replace(",", ".")) * 1000);
  else rub = Number(raw.replace(/[.\s,]/g, ""));
  if (!Number.isFinite(rub) || rub < 5000 || rub > 1_000_000) return null;
  return { rest: s.slice(0, m.index! + (m[0].length - m[0].trimStart().length)).replace(/[\s\-—–:=]+$/, ""), rub };
}

const VARIANTS: [RegExp, string][] = [
  [/^pro\s*max\b/i, "Pro Max"],
  [/^pro\b/i, "Pro"],
  [/^plus\b/i, "Plus"],
  [/^mini\b/i, "mini"],
  [/^max\b/i, "Pro Max"],
  [/^air\b/i, "Air"],
];

/** Модель в начале текста: «iPhone 17 Pro Max», «17 Pro», «16e», «iPhone Air». */
function takeModel(s: string, requireWord: boolean): { model: string; gen: number; rest: string } | null {
  let t = s.trim();
  const word = /^(?:apple\s+)?(?:iphone|айфон)\s*/i.exec(t);
  if (word) t = t.slice(word[0].length);
  else if (requireWord) return null;
  if (/^air\b/i.test(t)) {
    const rest = t.slice(3).trim();
    // «Air 13 (M4…)» — это MacBook; iPhone Air без слова iPhone пишут сразу с памятью: «Air 256 Sky Blue»
    if (!word && !/^(256|512|1\s*(tb|тб)|2\s*(tb|тб))(?![\p{L}\d])/iu.test(rest)) return null;
    return { model: "iPhone Air", gen: 17, rest };
  }
  const m = /^(1[1-9]|SE)\s*(e\b)?/i.exec(t);
  if (!m) return null;
  const genTxt = m[1].toUpperCase();
  t = t.slice(m[0].length).trim();
  let name = `iPhone ${genTxt}${m[2] ? "e" : ""}`;
  for (const [re, label] of VARIANTS) {
    const v = re.exec(t);
    if (v) {
      name += " " + label;
      t = t.slice(v[0].length).trim();
      break;
    }
  }
  // без слова iPhone цифра должна сопровождаться памятью или вариантом, иначе это не телефон
  if (!word && name === `iPhone ${genTxt}` && !/^\d{2,4}\s*(gb|гб|g|tb|тб)?(?![\p{L}\d])/iu.test(t)) return null;
  return { model: name, gen: genTxt === "SE" ? 9 : Number(genTxt), rest: t };
}

/** Память: 128 / 256GB / 1TB / 1 Тб. */
function takeMemory(s: string): { memory: string; gb: number; rest: string } | null {
  const m = /(?:^|\s)(64|128|256|512|1024|1|2)\s*(gb|гб|g|tb|тб|т)?(?![\p{L}\d])(?!\s*\/)/iu.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase();
  let gb: number;
  if (n <= 2) {
    if (!/^(tb|тб|т)$/.test(unit)) return null;
    gb = n * 1024;
  } else gb = n === 1024 ? 1024 : n;
  const memory = gb >= 1024 ? `${gb / 1024} ТБ` : `${gb} ГБ`;
  return { memory, gb, rest: (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).trim() };
}

const SIM_RE = /(?<![\p{L}\d])(e-?sim|esim|2\s?sim|dual\s?sim|sim\s?\+\s?esim|nano\s?sim|sim|есим|сим)(?![\p{L}\d])/giu;

const cap = (s: string) =>
  s
    .split(" ")
    .filter(Boolean)
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");

const VARIANT_ORDER: Record<string, number> = { "": 0, e: 1, mini: 2, Plus: 3, Air: 4, Pro: 5, "Pro Max": 6 };

export function parseIphonePrice(text: string): ParseResult {
  const items: ParsedIphone[] = [];
  const skipped: string[] = [];
  let ctx: { model: string; gen: number; memory?: string; gb?: number } | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const raw = rawLine.trim();
    if (!raw) continue;
    const { text: noFlags, codes } = flagsToCodes(raw);
    const line = stripEmoji(noFlags).replace(/^[•·\-–—*]+\s*/, "");
    if (!line) continue;
    const price = takePrice(line);

    if (OTHER_DEVICES.test(line)) {
      ctx = null;
      continue;
    }

    let body = price ? price.rest : line;
    let model = takeModel(body, false);
    if (model) body = model.rest;

    if (!price) {
      // заголовок раздела: «iPhone 17 Pro Max» или «17 Pro 256»; любой другой заголовок сбрасывает раздел
      if (model) {
        const mem = takeMemory(body);
        ctx = { model: model.model, gen: model.gen, memory: mem?.memory, gb: mem?.gb };
      } else if (!/^[\d\s]+$/.test(line) && line.length > 2 && !takeMemory(line)) ctx = ctx && /гарант|предзаказ|выдача|доставк/i.test(line) ? ctx : null;
      continue;
    }

    if (!model && ctx) model = { model: ctx.model, gen: ctx.gen, rest: body };
    if (!model) {
      if (/(iphone|айфон)/i.test(line)) skipped.push(raw);
      continue;
    }
    let mem = takeMemory(body);
    if (mem) body = mem.rest;
    else if (ctx?.memory && ctx.model === model.model) mem = { memory: ctx.memory, gb: ctx.gb!, rest: body };
    if (!mem) {
      skipped.push(raw);
      continue;
    }
    const sims = [...body.matchAll(SIM_RE)].map((x) => x[1].toLowerCase().replace(/[-\s]/g, ""));
    const color = cap(
      body
        .replace(SIM_RE, " ")
        .replace(/[()[\]|,/\\]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    const sim = sims.includes("esim") ? "eSIM" : sims.length ? "SIM+eSIM" : "";
    const region = [codes.join("/"), sim].filter(Boolean).join(" ");
    const variant = model.model === "iPhone Air" ? "Air" : model.model.replace(/^iPhone (\d+|SE|Air)/, "").trim() || (model.model.endsWith("e") ? "e" : "");
    items.push({
      model: model.model,
      memory: mem.memory,
      color: color || "—",
      region,
      cost: price.rub * 100,
      sortKey: model.gen * 100000 + (VARIANT_ORDER[variant] ?? 0) * 10000 + mem.gb,
    });
  }
  return dropOutliers(items, skipped);
}

/**
 * Защита от опечаток поставщика («812000» вместо «81200», «11.800» вместо «118.000»):
 * цена, которая в 1,7 раза дальше от медианы той же модели с той же памятью, не попадает в прайс.
 * Иначе можно продать дешевле закупки.
 */
function dropOutliers(items: ParsedIphone[], skipped: string[]): ParseResult {
  const groups = new Map<string, number[]>();
  for (const it of items) {
    const k = `${it.model}|${it.memory}`;
    groups.set(k, [...(groups.get(k) ?? []), it.cost]);
  }
  const median = (a: number[]) => {
    const s = [...a].sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)];
  };
  const ok: ParsedIphone[] = [];
  for (const it of items) {
    const g = groups.get(`${it.model}|${it.memory}`)!;
    if (g.length >= 3) {
      const med = median(g);
      if (it.cost > med * 1.7 || it.cost < med / 1.7) {
        skipped.push(`${it.model} ${it.memory} ${it.color} — ${it.cost / 100} (похоже на опечатку)`);
        continue;
      }
    }
    ok.push(it);
  }
  ok.sort((a, b) => a.sortKey - b.sortKey || a.color.localeCompare(b.color) || a.cost - b.cost);
  return { items: ok, skipped };
}
