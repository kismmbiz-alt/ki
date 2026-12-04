"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Check, Plus, Trash2 } from "lucide-react";
import type { ActionState } from "@/lib/action";
import { btn } from "@/components/ui";
import { deleteOwnPriceAction, saveOwnPriceAction } from "../actions";

const field = "w-full rounded-md border border-slate-200 bg-[var(--field)] px-2 py-1.5 text-sm";

function SaveBtn({ label = "Сохранить" }: { label?: string }) {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} className={btn()} title={label}>
      {label === "Добавить" ? <Plus size={16} /> : <Check size={16} />} {pending ? "…" : label}
    </button>
  );
}

const Msg = ({ s }: { s: ActionState }) =>
  s?.error ? <div className="mt-1 text-xs text-red-700">{s.error}</div> : s?.ok ? <div className="mt-1 text-xs text-green-700">{s.ok}</div> : null;

const rubInput = (kop: number | null) => (kop === null ? "" : String(Math.round(kop / 100)));

export type RowData = {
  id: string;
  model: string;
  memoryGb: number;
  condition: string;
  title: string;
  conditionLabel: string;
  buyPrice: number | null;
  marketPrice: number | null;
  note: string;
  manual: boolean;
  edited: string;
  highlight: boolean;
};

/** Строка прайса с полями цен: поправили — «Сохранить». */
export function OwnPriceRow({ r }: { r: RowData }) {
  const [state, save] = useActionState<ActionState, FormData>(saveOwnPriceAction, undefined);
  const [delState, del] = useActionState<ActionState, FormData>(deleteOwnPriceAction, undefined);
  const formId = `own-${r.id}`;
  return (
    <tr className={`border-t border-slate-100 align-top ${r.highlight ? "bg-blue-50" : ""}`}>
      <td className="px-2 py-2">
        <div className="font-medium">{r.title}</div>
        <div className="text-xs text-slate-500">{r.conditionLabel}</div>
        <form id={formId} action={save}>
          <input type="hidden" name="id" value={r.id} />
          <input type="hidden" name="model" value={r.model} />
          <input type="hidden" name="memoryGb" value={r.memoryGb} />
          <input type="hidden" name="condition" value={r.condition} />
        </form>
      </td>
      <td className="px-2 py-2">
        <input form={formId} name="buyPrice" inputMode="numeric" defaultValue={rubInput(r.buyPrice)} placeholder="—" className={`${field} w-28`} />
      </td>
      <td className="px-2 py-2">
        <input form={formId} name="marketPrice" inputMode="numeric" defaultValue={rubInput(r.marketPrice)} placeholder="—" className={`${field} w-28`} />
      </td>
      <td className="px-2 py-2">
        <input form={formId} name="note" defaultValue={r.note} className={`${field} min-w-40`} />
      </td>
      <td className="px-2 py-2 text-xs text-slate-500">
        {r.manual ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">вручную</span> : "из Excel"}
        <div className="mt-1">{r.edited}</div>
      </td>
      <td className="px-2 py-2">
        <div className="flex items-center gap-2">
          <button form={formId} className={btn()}>
            <Check size={16} /> Сохранить
          </button>
          <form action={del}>
            <input type="hidden" name="id" value={r.id} />
            <button onClick={(e) => !confirm(`Удалить ${r.title}, ${r.conditionLabel}?`) && e.preventDefault()} className="rounded-md p-2 text-red-700 hover:bg-red-50" title="Удалить строку">
              <Trash2 size={16} />
            </button>
          </form>
        </div>
        <Msg s={state ?? delState} />
      </td>
    </tr>
  );
}

/** Добавить модель вручную. Если такая модель/память/состояние уже есть — цены обновятся. */
export function AddOwnPrice({
  models,
  memories,
  conditions,
  initial,
}: {
  models: readonly string[];
  memories: { value: number; label: string }[];
  conditions: { value: string; label: string }[];
  initial: { model?: string; memoryGb?: number; condition?: string };
}) {
  const [state, save] = useActionState<ActionState, FormData>(saveOwnPriceAction, undefined);
  return (
    <form action={save} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-7 lg:items-end">
      <label className="block lg:col-span-2">
        <span className="mb-1 block text-xs font-medium text-slate-500">Модель</span>
        <select name="model" required defaultValue={initial.model ?? ""} className={field}>
          <option value="">Выберите модель</option>
          {models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-slate-500">Память</span>
        <select name="memoryGb" required defaultValue={initial.memoryGb ?? ""} className={field}>
          <option value="">Выберите</option>
          {memories.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-slate-500">Состояние</span>
        <select name="condition" defaultValue={initial.condition ?? ""} className={field}>
          {conditions.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-slate-500">Цена выкупа, ₽</span>
        <input name="buyPrice" inputMode="numeric" className={field} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-slate-500">Цена продажи, ₽</span>
        <input name="marketPrice" inputMode="numeric" className={field} />
      </label>
      <SaveBtn label="Добавить" />
      <label className="block sm:col-span-2 lg:col-span-6">
        <span className="mb-1 block text-xs font-medium text-slate-500">Комментарий для менеджера (необязательно)</span>
        <input name="note" className={field} />
      </label>
      <div className="sm:col-span-2 lg:col-span-7">
        <Msg s={state} />
      </div>
    </form>
  );
}
