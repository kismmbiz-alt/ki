"use client";

// Выбор группы товаров как в LiveSklad: поле с поиском, выпадающее дерево групп и подгрупп
// со стрелками раскрытия, крестик очистки и «Создать группу» внизу списка.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, Trash2, X } from "lucide-react";
import { inputCls } from "./ui";
import { deleteGroup, saveGroup } from "@/app/(app)/stock/group-actions";

export type PickerGroup = { id: string; name: string; parentId: string | null; salaryPercent?: number | null; salaryFixed?: number | null };
type Extra = { id: string; label: string };

const byName = (a: PickerGroup, b: PickerGroup) => a.name.localeCompare(b.name, "en");

function childrenMap(groups: PickerGroup[]) {
  const ids = new Set(groups.map((g) => g.id));
  const m = new Map<string | null, PickerGroup[]>();
  for (const g of groups) {
    const p = g.parentId && ids.has(g.parentId) ? g.parentId : null;
    m.set(p, [...(m.get(p) ?? []), g]);
  }
  for (const l of m.values()) l.sort(byName);
  return m;
}

export function pathOf(groups: PickerGroup[], id: string | null | undefined) {
  const by = new Map(groups.map((g) => [g.id, g]));
  const out: PickerGroup[] = [];
  let cur = id ? by.get(id) : undefined;
  while (cur && !out.includes(cur)) {
    out.unshift(cur);
    cur = cur.parentId ? by.get(cur.parentId) : undefined;
  }
  return out;
}

export function descendantsOf(groups: PickerGroup[], id: string) {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const g of groups) if (g.parentId === out[i] && !out.includes(g.id)) out.push(g.id);
  return out;
}

export function salaryLabel(g: { salaryPercent?: number | null; salaryFixed?: number | null }) {
  const p: string[] = [];
  if (g.salaryPercent != null) p.push(`${(g.salaryPercent / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}%`);
  if (g.salaryFixed != null) p.push(`${(g.salaryFixed / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} руб`);
  return p.join(", ");
}

/** Подсветка найденного куска названия. */
export function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-amber-300/70 px-0 text-inherit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/** Какие группы видны при поиске: совпавшие и все их родители. */
export function searchVisible(groups: PickerGroup[], q: string) {
  const s = q.trim().toLowerCase();
  if (!s) return null;
  const show = new Set<string>();
  for (const g of groups) if (g.name.toLowerCase().includes(s)) for (const x of pathOf(groups, g.id)) show.add(x.id);
  return show;
}

export function GroupPicker({
  groups: initial,
  name,
  value,
  defaultValue = "",
  onChange,
  placeholder = "Без группы",
  extra = [],
  create = false,
  exclude,
  className = "",
  disabled,
}: {
  groups: PickerGroup[];
  /** имя скрытого поля для обычной формы */
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  placeholder?: string;
  /** строки над деревом: «Все группы», «Без группы» */
  extra?: Extra[];
  /** «Создать группу» внизу списка */
  create?: boolean;
  /** не показывать эту группу и её подгруппы (для «Вложенности») */
  exclude?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [added, setAdded] = useState<PickerGroup[]>([]);
  const groups = useMemo(() => [...initial, ...added.filter((a) => !initial.some((g) => g.id === a.id))], [initial, added]);
  const [inner, setInner] = useState(defaultValue);
  const cur = value ?? inner;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [typing, setTyping] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const banned = useMemo(() => new Set(exclude ? descendantsOf(groups, exclude) : []), [groups, exclude]);
  const pool = useMemo(() => groups.filter((g) => !banned.has(g.id)), [groups, banned]);
  const kids = useMemo(() => childrenMap(pool), [pool]);
  const found = useMemo(() => (typing ? searchVisible(pool, q) : null), [pool, q, typing]);

  const selected = groups.find((g) => g.id === cur);
  const label = selected ? selected.name : (extra.find((e) => e.id === cur)?.label ?? "");

  useEffect(() => {
    if (!open) return;
    // раскрыть путь до выбранной группы
    setExpanded((s) => new Set([...s, ...pathOf(groups, cur).map((g) => g.id)]));
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) {
        setOpen(false);
        setTyping(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = (id: string) => {
    setInner(id);
    onChange?.(id);
    setOpen(false);
    setTyping(false);
    setQ("");
  };
  const toggle = (id: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const rows: { g: PickerGroup; depth: number; hasKids: boolean; isOpen: boolean }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const g of kids.get(parent) ?? []) {
      if (found && !found.has(g.id)) continue;
      const hasKids = (kids.get(g.id) ?? []).some((k) => !found || found.has(k.id));
      const isOpen = !!found || expanded.has(g.id);
      rows.push({ g, depth, hasKids, isOpen });
      if (hasKids && isOpen) walk(g.id, depth + 1);
    }
  };
  walk(null, 0);

  return (
    <div ref={box} className={`relative ${className}`}>
      {name && <input type="hidden" name={name} value={cur} />}
      <div className="relative">
        <input
          className={`${inputCls} pr-14`}
          value={typing ? q : label}
          placeholder={placeholder}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setTyping(true);
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              setTyping(false);
            }
            if (e.key === "Enter") {
              e.preventDefault();
              const s = q.trim().toLowerCase();
              const hit = typing && s ? pool.find((g) => g.name.toLowerCase() === s) ?? rows.find((r) => r.g.name.toLowerCase().includes(s))?.g : undefined;
              if (hit) pick(hit.id);
            }
          }}
        />
        <span className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1">
          {cur && !disabled && !extra.some((e) => e.id === cur) && (
            <button type="button" onClick={() => pick(extra.find((e) => e.id === "")?.id ?? "")} className="rounded-full bg-red-500 p-0.5 text-white hover:bg-red-600" aria-label="Очистить группу" title="Очистить">
              <X size={11} strokeWidth={3} />
            </button>
          )}
          <ChevronDown size={15} className="pointer-events-none text-slate-400" />
        </span>
      </div>

      {open && !disabled && (
        <div className="absolute z-50 mt-1 w-full min-w-64 overflow-hidden rounded-lg border border-blue-500 bg-[var(--card)] text-sm shadow-xl">
          <div className="scroll-thin max-h-80 overflow-y-auto py-1">
            {!found &&
              extra.map((e) => (
                <button key={e.id || "_"} type="button" onClick={() => pick(e.id)} className={`block w-full px-3 py-1.5 text-left font-medium ${cur === e.id ? "bg-blue-600 text-white" : "text-slate-800 hover:bg-slate-100"}`}>
                  {e.label}
                </button>
              ))}
            {rows.map(({ g, depth, hasKids, isOpen }) => (
              <div key={g.id} className={`flex items-center ${cur === g.id ? "bg-blue-600 text-white" : "text-slate-800 hover:bg-slate-100"}`} style={{ paddingLeft: 4 + depth * 16 }}>
                {hasKids ? (
                  <button type="button" onClick={() => toggle(g.id)} className="shrink-0 rounded p-1 opacity-70 hover:opacity-100" aria-label={isOpen ? "Свернуть" : "Раскрыть"}>
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </button>
                ) : (
                  <span className="w-[21px] shrink-0" />
                )}
                <button type="button" onClick={() => pick(g.id)} className="min-w-0 flex-1 truncate py-1.5 pr-3 text-left">
                  <Highlight text={g.name} q={found ? q.trim() : ""} />
                  {salaryLabel(g) && <i className="opacity-70"> – {salaryLabel(g)}</i>}
                </button>
              </div>
            ))}
            {!rows.length && <p className="px-3 py-3 text-center text-slate-400">{found ? "Ничего не найдено" : "Групп пока нет"}</p>}
          </div>
          {create && (
            <button type="button" onClick={() => setDialog(typing ? q.trim() : "")} className="block w-full border-t border-slate-200 px-3 py-2 text-left text-blue-600 hover:bg-slate-100">
              Создать группу
            </button>
          )}
        </div>
      )}

      {dialog !== null && (
        <GroupDialog
          groups={groups}
          initialName={dialog}
          onClose={() => setDialog(null)}
          onSaved={(g) => {
            setAdded((a) => [...a, g]);
            setDialog(null);
            pick(g.id);
          }}
        />
      )}
    </div>
  );
}

/** Окно «Новая группа» / «Настройки группы» (как в LiveSklad). */
export function GroupDialog({
  groups,
  group,
  parentId: parent0 = "",
  initialName = "",
  onClose,
  onSaved,
  onDeleted,
}: {
  groups: PickerGroup[];
  /** есть — «Настройки группы», нет — «Новая группа» */
  group?: PickerGroup;
  parentId?: string;
  initialName?: string;
  onClose: () => void;
  onSaved: (g: PickerGroup) => void;
  onDeleted?: (parentId: string | null) => void;
}) {
  const [name, setName] = useState(group?.name ?? initialName);
  const [parentId, setParentId] = useState(group ? (group.parentId ?? "") : parent0);
  const [pctOn, setPctOn] = useState(group?.salaryPercent != null);
  const [fixOn, setFixOn] = useState(group?.salaryFixed != null);
  const [pct, setPct] = useState(group?.salaryPercent != null ? String(group.salaryPercent / 100) : "");
  const [fix, setFix] = useState(group?.salaryFixed != null ? String(group.salaryFixed / 100) : "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  const save = async () => {
    setBusy(true);
    setErr("");
    const r = await saveGroup({
      id: group?.id,
      name,
      parentId: parentId || null,
      ...(group ? { salaryPercent: pctOn ? pct || "0" : null, salaryFixed: fixOn ? fix || "0" : null } : {}),
    });
    setBusy(false);
    if (r.error || !r.id) return setErr(r.error ?? "Ошибка");
    const pctK = group && pctOn ? Math.round(Number((pct || "0").replace(",", ".")) * 100) : null;
    const fixK = group && fixOn ? Math.round(Number((fix || "0").replace(",", ".")) * 100) : null;
    onSaved({ id: r.id, name: name.trim(), parentId: parentId || null, salaryPercent: pctK, salaryFixed: fixK });
  };
  const remove = async () => {
    if (!group) return;
    setBusy(true);
    const r = await deleteGroup(group.id);
    setBusy(false);
    if (r.error) return setErr(r.error);
    onDeleted?.(group.parentId);
  };

  const ui = (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-md rounded-xl border border-blue-500 bg-[var(--card)] p-5 shadow-2xl" role="dialog" aria-label={group ? "Настройки группы" : "Новая группа"}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-slate-900">{group ? "Настройки группы" : "Новая группа"}</h3>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Закрыть">
            <X size={18} />
          </button>
        </div>
        <div className="space-y-3">
          <label className="block">
            {group && <span className="mb-1 block text-xs font-medium text-slate-500">Название</span>}
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Название" autoFocus onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save())} />
          </label>
          <div>
            {group && <span className="mb-1 block text-xs font-medium text-slate-500">Вложенность</span>}
            <GroupPicker groups={groups} value={parentId} onChange={setParentId} placeholder="Вложить в группу" exclude={group?.id} />
          </div>
          {group && (
            <>
              <h4 className="pt-2 text-base font-semibold text-slate-900">Зарплата</h4>
              <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">
                Для группы можно задать свои правила расчёта зарплаты. Они будут приоритетными по отношению к настройкам, указанным в карточке сотрудника. Действуют и на подгруппы, если у подгруппы нет своих.
              </p>
              <div className="grid grid-cols-[1fr_9rem] items-center gap-2 text-sm">
                <label className="flex items-center gap-2 text-slate-700">
                  <input type="checkbox" checked={pctOn} onChange={(e) => setPctOn(e.target.checked)} className="h-4 w-4" /> Процент
                </label>
                {pctOn ? <input className={`${inputCls} text-right`} inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="0.00" /> : <span />}
                <label className="flex items-center gap-2 text-slate-700">
                  <input type="checkbox" checked={fixOn} onChange={(e) => setFixOn(e.target.checked)} className="h-4 w-4" /> Фиксированная, ₽
                </label>
                {fixOn ? <input className={`${inputCls} text-right`} inputMode="decimal" value={fix} onChange={(e) => setFix(e.target.value)} placeholder="0.00" /> : <span />}
              </div>
            </>
          )}
          {err && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
          {askDelete ? (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
              Удалить группу «{group?.name}»? Её товары и подгруппы перейдут {group?.parentId ? `в «${groups.find((g) => g.id === group.parentId)?.name}»` : "в «Без группы»"}.
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={busy} onClick={remove} className="rounded-lg bg-red-600 px-3 py-1.5 text-white hover:bg-red-700">
                  Удалить
                </button>
                <button type="button" onClick={() => setAskDelete(false)} className="rounded-lg px-3 py-1.5 text-slate-600 hover:bg-white">
                  Не удалять
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 pt-1">
              <button type="button" disabled={busy} onClick={save} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60">
                {busy ? "Сохраняю…" : group ? "Сохранить" : "Создать"}
              </button>
              <button type="button" onClick={onClose} className="rounded-lg bg-slate-100 px-4 py-2 text-sm text-slate-700 hover:bg-slate-200">
                Отмена
              </button>
              {group && (
                <button type="button" onClick={() => setAskDelete(true)} className="ml-auto rounded-lg p-2 text-red-500 hover:bg-red-50" aria-label="Удалить группу" title="Удалить группу">
                  <Trash2 size={18} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
  return mounted ? createPortal(ui, document.body) : null;
}
