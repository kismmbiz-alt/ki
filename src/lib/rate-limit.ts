/**
 * Защита от подбора паролей и кодов: не больше N неудачных попыток за окно времени.
 * Хранится в памяти процесса (на сервере CRM работает один процесс), после перезапуска счёт обнуляется.
 */
const hits = new Map<string, number[]>();

export function tooMany(key: string, max: number, windowMin: number) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMin * 60_000);
  hits.set(key, list);
  return list.length >= max;
}

export function fail(key: string) {
  const list = hits.get(key) ?? [];
  list.push(Date.now());
  hits.set(key, list);
  if (hits.size > 20000) for (const k of [...hits.keys()].slice(0, 5000)) hits.delete(k); // не раздуваем память
}

export const reset = (key: string) => hits.delete(key);

/** IP клиента: Caddy передаёт его в X-Forwarded-For. */
export function clientIp(h: Headers) {
  return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "local";
}
