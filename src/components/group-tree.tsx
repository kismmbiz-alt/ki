"use client";

// Дерево групп слева на складе как в LiveSklad: поиск по группам, стрелки раскрытия (не меняют выбор),
// клик по названию — показать товары группы и подгрупп, меню ⋮: «Добавить подгруппу», «Скопировать путь», «Настройки группы»,
// внизу «+ Новая группа». Счётчики считаются по текущему фильтру (в наличии / все …), пустые не показываются.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, MoreVertical, Search, X } from "lucide-react";
import { GroupDialog, Highlight, pathOf, salaryLabel, searchVisible, type PickerGroup } from "./group-picker";

type TG = PickerGroup & { n: number };
const KEY = "crm.groups.open";

export function GroupTree({
  groups,
  total,
  noneCount,
  selected,
  baseHref,
  allLabel,
  canEdit,
}: {
  groups: TG[];
  total: number;
  noneCount: number;
  selected: string | null;
  /** адрес списка без параметра g */
  baseHref: string;
  allLabel: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ edit?: TG; parentId?: string } | null>(null);
  const [toast, setToast] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let saved: string[] = [];
    try {
      saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    } catch {}
    setOpen(new Set([...saved, ...pathOf(groups, selected).map((g) => g.id)]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  const store = (s: Set<string>) => {
    try {
      localStorage.setItem(KEY, JSON.stringify([...s]));
    } catch {}
  };
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      store(n);
      return n;
    });

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => menuRef.current && !menuRef.current.contains(e.target as Node) && setMenu(null);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const href = (g: string | null) => {
    const u = new URL(baseHref, "http://x");
    if (g) u.searchParams.set("g", g);
    else u.searchParams.delete("g");
    return u.pathname + (u.search || "");
  };
  const go = (g: string | null) => {
    if (g) {
      const n = new Set(open);
      n.add(g);
      setOpen(n);
      store(n);
    }
    router.push(href(g));
  };

  const found = useMemo(() => searchVisible(groups, q), [groups, q]);
  const kids = useMemo(() => {
    const ids = new Set(groups.map((g) => g.id));
    const m = new Map<string | null, TG[]>();
    for (const g of groups) {
      const p = g.parentId && ids.has(g.parentId) ? g.parentId : null;
      m.set(p, [...(m.get(p) ?? []), g]);
    }
    for (const l of m.values()) l.sort((a, b) => a.name.localeCompare(b.name, "en"));
    return m;
  }, [groups]);

  const rows: { g: TG; depth: number; hasKids: boolean; isOpen: boolean }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const g of kids.get(parent) ?? []) {
      if (found && !found.has(g.id)) continue;
      const hasKids = (kids.get(g.id) ?? []).some((k) => !found || found.has(k.id));
      const isOpen = !!found || open.has(g.id);
      rows.push({ g, depth, hasKids, isOpen });
      if (hasKids && isOpen) walk(g.id, depth + 1);
    }
  };
  walk(null, 0);

  const copyPath = async (g: TG) => {
    const text = pathOf(groups, g.id)
      .map((x) => x.name)
      .join(" / ");
    try {
      await navigator.clipboard.writeText(text);
      setToast(`Скопировано: ${text}`);
    } catch {
      setToast(text);
    }
    setMenu(null);
    setTimeout(() => setToast(""), 2500);
  };

  const line = (on: boolean) => `group flex items-center rounded-md pr-1 ${on ? "bg-blue-50 font-medium text-blue-700" : "text-slate-700 hover:bg-slate-100"}`;

  return (
    <div className="card overflow-hidden text-sm">
      <div className="relative border-b border-slate-200">
        <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Группы" className="w-full bg-transparent py-2.5 pr-8 pl-8 text-sm text-slate-900 outline-none placeholder:text-slate-400" />
        {q && (
          <button type="button" onClick={() => setQ("")} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-red-500 p-0.5 text-white" aria-label="Очистить поиск">
            <X size={11} strokeWidth={3} />
          </button>
        )}
      </div>
      <div className="scroll-thin max-h-[calc(100dvh-14rem)] overflow-y-auto p-1.5">
        <button type="button" onClick={() => go(null)} className={`${line(!selected)} w-full justify-between py-1.5 pl-2.5 font-semibold`}>
          <span>{allLabel}</span>
          <span className="text-xs font-normal text-slate-400">{total}</span>
        </button>
        <button type="button" onClick={() => go("none")} className={`${line(selected === "none")} w-full justify-between py-1.5 pl-2.5 font-semibold`}>
          <span>Без группы</span>
          <span className="text-xs font-normal text-slate-400">{noneCount || ""}</span>
        </button>
        {rows.map(({ g, depth, hasKids, isOpen }) => (
          <div key={g.id} className={`${line(selected === g.id)} relative`} style={{ paddingLeft: depth * 14 }}>
            {hasKids ? (
              <button type="button" onClick={() => toggle(g.id)} className="shrink-0 rounded p-1 text-slate-400 hover:text-slate-700" aria-label={isOpen ? "Свернуть" : "Раскрыть"}>
                {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
            ) : (
              <span className="w-[21px] shrink-0" />
            )}
            <button type="button" onClick={() => go(g.id)} className="min-w-0 flex-1 py-1.5 text-left">
              <span className="break-words">
                <Highlight text={g.name} q={q.trim()} />
              </span>
              {salaryLabel(g) && <i className="text-slate-500"> – {salaryLabel(g)}</i>}
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => setMenu(menu === g.id ? null : g.id)}
                className={`shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 ${menu === g.id ? "visible" : "invisible group-hover:visible"} max-md:visible`}
                aria-label="Меню группы"
              >
                <MoreVertical size={14} />
              </button>
            )}
            <span className="w-7 shrink-0 text-right text-xs text-slate-400">{g.n || ""}</span>
            {menu === g.id && (
              <div ref={menuRef} className="absolute top-full right-6 z-40 w-48 rounded-lg border border-blue-500 bg-[var(--card)] py-1 shadow-xl">
                {[
                  ["Добавить подгруппу", () => (setDialog({ parentId: g.id }), setMenu(null))],
                  ["Скопировать путь", () => copyPath(g)],
                  ["Настройки группы", () => (setDialog({ edit: g }), setMenu(null))],
                ].map(([l, fn]) => (
                  <button key={l as string} type="button" onClick={fn as () => void} className="block w-full px-3 py-1.5 text-left text-slate-700 hover:bg-slate-100">
                    {l as string}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {found && !rows.length && <p className="px-2.5 py-2 text-slate-400">Группы не найдены</p>}
        {canEdit && (
          <button type="button" onClick={() => setDialog({})} className="mt-1 ml-2.5 border-b border-dashed border-slate-400 text-slate-600 hover:text-blue-600">
            + Новая группа
          </button>
        )}
      </div>
      {toast && <div className="border-t border-slate-200 bg-green-50 px-3 py-2 text-xs text-green-700">{toast}</div>}
      {dialog && (
        <GroupDialog
          groups={groups}
          group={dialog.edit}
          parentId={dialog.parentId ?? ""}
          initialName={found ? q.trim() : ""}
          onClose={() => setDialog(null)}
          onSaved={(g) => {
            setDialog(null);
            if (g.parentId) {
              const n = new Set(open);
              n.add(g.parentId);
              setOpen(n);
              store(n);
            }
            router.refresh();
          }}
          onDeleted={(parentId) => {
            setDialog(null);
            if (selected === dialog.edit?.id) router.push(href(parentId));
            else router.refresh();
          }}
        />
      )}
    </div>
  );
}
