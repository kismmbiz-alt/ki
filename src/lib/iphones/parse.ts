/**
 * Разбор прайса поставщика новых iPhone из текста поста Telegram.
 *
 * Поставщики пишут строки по-разному, например:
 *   18 Pro Max 256 Black-125.000🇰🇷🇭🇰(1 sim+e sim)
 *   17 Pro 512 Orange-107.500🇺🇸(e sim) актив 🔥
 *   Air 1TB Space Black  - 83000 🇯🇵(e sim)ASIS
 *   🇮🇳iPhone 16 128 Black — 61500
 *   iPhone 17 Pro            ← заголовок, дальше строки без модели
 *   256 Silver — 99 000
 * Цена — последнее число вида 116.000 / 116 000 / 116000 в строке; после неё могут идти флаги стран,
 * SIM и пометки («актив», «ASIS», «CPO», «обменка»…). «🚗» вместо цены — в пути, пропускаем.
 */

export type ParsedIphone = {
  model: string; // iPhone 17 Pro Max
  memory: string; // 256 ГБ / 1 ТБ
  color: string;
  region: string; // US/JP eSIM, KR/HK SIM+eSIM
  note: string; // пометка поставщика: актив, ASIS, CPO… (пусто — новый)
  cost: number; // коп.
  sortKey: number;
};

export type ParseResult = { items: ParsedIphone[]; skipped: string[] };

// \b в JS не понимает русские буквы, поэтому границы слова — через (?<![\p{L}\d]) … (?![\p{L}\d])
const W0 = "(?<![\\p{L}\\d])";
const W1 = "(?![\\p{L}\\d])";

const OTHER_DEVICES = new RegExp(
  `${W0}(ipad|macbook|imac|mac\\s?mini|mac\\s?studio|watch|airpods?|earpods|pencil|airtag|magsafe|adapter|блок|зарядк\\p{L}*|кабель|cable|чех[оа]л\\p{L}*|case|strap|стекло|плёнк\\p{L}*|пленк\\p{L}*|galaxy|samsung|pixel|honor|xiaomi|redmi|poco|huawei|oneplus|realme|tecno|infinix|vivo|oppo|nothing|sony|playstation|dyson|jbl|яндекс|mac|rimowa|гаранти\\p{L}*|m[1-6](?:\\s*(?:pro|max))?)${W1}`,
  "iu",
);

/** Пометки, которые значат «не совсем новый» — показываем менеджеру. */
const NOTES: [RegExp, string][] = [
  [new RegExp(`${W0}актив\\p{L}*${W1}`, "iu"), "актив"],
  [new RegExp(`${W0}as[\\s-]?is${W1}`, "iu"), "ASIS"],
  [new RegExp(`${W0}cpo${W1}`, "iu"), "CPO"],
  [new RegExp(`${W0}обменк\\p{L}*${W1}`, "iu"), "обменка"],
  [new RegExp(`${W0}замен\\p{L}*\\s+\\p{L}+(?:\\s+в\\s+сц)?`, "iu"), "замена в СЦ"],
  [new RegExp(`${W0}(б\\/у|бу|восстановл\\p{L}*|refurb\\p{L}*|уценк\\p{L}*|витрин\\p{L}*|без\\s+коробки)${W1}`, "iu"), "б/у"],
];

/** Флаг из двух «региональных букв» → код страны (🇺🇸 → US). */
const LOOKALIKE: Record<string, string> = { а: "a", е: "e", о: "o", р: "p", с: "c", х: "x", к: "k", м: "m", т: "t", у: "y", А: "A", Е: "E", О: "O", Р: "P", С: "C", Х: "X", К: "K", М: "M", Т: "T", У: "Y" };
/** «Prо Maх» с русскими о/х: в словах, где смешаны латиница и кириллица, кириллицу меняем на похожую латиницу. */
const latinize = (s: string) =>
  s.replace(/\p{L}+/gu, (w) => (/[a-z]/i.test(w) && /[а-яё]/i.test(w) ? w.replace(/[аеорсхкмтуАЕОРСХКМТУ]/g, (c) => LOOKALIKE[c] ?? c) : w));

function flagsToCodes(s: string): { text: string; codes: string[] } {
  const codes: string[] = [];
  const text = s.replace(/([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu, (_, a: string, b: string) => {
    const c = String.fromCharCode(a.codePointAt(0)! - 0x1f1e6 + 65, b.codePointAt(0)! - 0x1f1e6 + 65);
    if (!codes.includes(c)) codes.push(c);
    return " ";
  });
  return { text, codes };
}

const stripEmoji = (s: string) =>
  s
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}\u{E0000}-\u{E007F}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Цена: последнее в строке число 116.000 / 116 000 / 116000 (5 000 – 1 000 000 ₽).
 * Возвращает текст до цены (модель, память, цвет) и после неё (страна, SIM, пометки).
 */
function takePrice(s: string): { body: string; tail: string; rub: number } | null {
  const re = /(?<![\d.,])(\d{1,3}(?:[.,\s]\d{3})+|\d{4,7})(?![\d]|[.,]\d)\s*(?:₽|р\.?|руб\.?|rub)?/giu;
  let best: { index: number; len: number; rub: number } | null = null;
  for (const m of s.matchAll(re)) {
    const rub = Number(m[1].replace(/[.,\s]/g, ""));
    if (rub >= 5000 && rub <= 1_000_000) best = { index: m.index!, len: m[0].length, rub };
  }
  if (!best) return null;
  const body = s.slice(0, best.index).replace(/[\s\-—–:=]+$/, "").trim();
  const tail = s.slice(best.index + best.len).trim();
  // число перед ним — память или модель («13 128»), а не цена: перед ценой должен быть цвет или разделитель
  if (!body) return null;
  return { body, tail, rub: best.rub };
}

const VARIANTS: [RegExp, string][] = [
  [/^pro\s*max\b/i, "Pro Max"],
  [/^pro\b/i, "Pro"],
  [/^plus\b/i, "Plus"],
  [/^mini\b/i, "mini"],
  [/^max\b/i, "Pro Max"],
];
const NAMED = /^(air|duo|fold|flip)(?![\p{L}\d])/iu;
const MEM_AHEAD = /^(64|128|256|512|1\s*(tb|тб|т)|2\s*(tb|тб|т))(?![\p{L}\d])/iu;

/** Модель в начале текста: «iPhone 17 Pro Max», «17 Pro», «16e», «Air», «iPhone Duo». */
function takeModel(s: string): { model: string; gen: number; rest: string } | null {
  let t = s.trim();
  const word = /^(?:apple\s+)?(?:iphone|айфон)\s*/i.exec(t);
  if (word) t = t.slice(word[0].length);
  const named = NAMED.exec(t);
  if (named) {
    const rest = t.slice(named[0].length).trim();
    // «Air 13 (M4…)» — это MacBook; без слова iPhone модель с именем пишут сразу с памятью: «Air 256 Sky Blue»
    if (!word && !MEM_AHEAD.test(rest)) return null;
    const name = named[1][0].toUpperCase() + named[1].slice(1).toLowerCase();
    return { model: `iPhone ${name}`, gen: name === "Air" ? 17 : 18, rest };
  }
  const m = /^(1[1-9]|SE)\s*(e(?![\p{L}\d]))?/iu.exec(t);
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
  if (!word && name === `iPhone ${genTxt}` && !MEM_AHEAD.test(t) && !/^\d{2,4}\s*(gb|гб|g)(?![\p{L}\d])/iu.test(t)) return null;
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
  } else gb = n;
  const memory = gb >= 1024 ? `${gb / 1024} ТБ` : `${gb} ГБ`;
  return { memory, gb, rest: (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).trim() };
}

/** SIM: «1 sim+e sim», «2sim» → SIM+eSIM; «e sim», «е sim» (русская е), «eSim» → eSIM. */
function simOf(s: string) {
  const t = s.toLowerCase().replace(/е/g, "e").replace(/s5m/g, "sim");
  if (/(2\s*sim|dual\s*sim|2\s*nano)/.test(t) && !/e\s*-?sim/.test(t)) return "2 SIM";
  if (/(\d\s*sim\s*\+|sim\s*\+\s*e|dual\s*sim|2\s*sim|nano\s*sim)/.test(t)) return "SIM+eSIM";
  if (/e[\s-]?sim/.test(t)) return "eSIM";
  return "";
}

const SIM_WORDS = /\(?\s*(\d\s*sim\s*\+\s*[eе]\s*-?\s*sim|[eе][\s-]?s[i5]m|dual\s*sim|2\s*sim|nano\s*sim|sim)\s*\)?/giu;

const cap = (s: string) =>
  s
    .split(" ")
    .filter(Boolean)
    .map((w) => (w.length > 2 && /^\p{Ll}/u.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");

const VARIANT_ORDER: Record<string, number> = { "": 0, e: 1, mini: 2, Plus: 3, Air: 4, Pro: 5, "Pro Max": 6, Duo: 7 };

export function parseIphonePrice(text: string): ParseResult {
  const items: ParsedIphone[] = [];
  const skipped: string[] = [];
  let ctx: { model: string; gen: number; memory?: string; gb?: number } | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const raw = rawLine.trim();
    if (!raw) continue;
    const { text: noFlags, codes } = flagsToCodes(raw);
    const line = latinize(stripEmoji(noFlags)).replace(/^[•·\-–—*]+\s*/, "");
    if (!line) continue;

    if (OTHER_DEVICES.test(line)) {
      ctx = null;
      continue;
    }
    const price = takePrice(line);

    if (!price) {
      // заголовок раздела: «iPhone 17 Pro Max» или «17 Pro 256»; любой другой заголовок сбрасывает раздел
      const head = takeModel(line);
      if (head) {
        const mem = takeMemory(head.rest);
        ctx = { model: head.model, gen: head.gen, memory: mem?.memory, gb: mem?.gb };
      } else if (/(iphone|айфон)/i.test(line) || /🚗/u.test(raw)) {
        // строка с iPhone без цены (в пути и т. п.) — раздел не меняется
      } else if (!/^[\d\s.,/]+$/.test(line) && line.length > 2) ctx = null;
      continue;
    }

    let body = price.body;
    let model = takeModel(body);
    if (model) body = model.rest;
    else if (ctx) model = { model: ctx.model, gen: ctx.gen, rest: body };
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

    const notes: string[] = [];
    for (const [re, label] of NOTES) if (re.test(line) && !notes.includes(label)) notes.push(label);
    let color = body;
    for (const [re] of NOTES) color = color.replace(new RegExp(re.source, "giu"), " ");
    color = cap(
      color
        .replace(SIM_WORDS, " ")
        .replace(/[()[\]|,/\\*]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    const sim = simOf(line);
    const region = [codes.join("/"), sim].filter(Boolean).join(" ");
    const variant = /^iPhone (Air|Duo)$/.test(model.model)
      ? model.model.slice(7)
      : model.model.replace(/^iPhone (\d+|SE)/, "").trim() || (/\de$/.test(model.model) ? "e" : "");
    items.push({
      model: model.model,
      memory: mem.memory,
      color: color || "—",
      region,
      note: notes.join(", "),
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
