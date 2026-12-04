"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Download, FileSpreadsheet } from "lucide-react";
import type { ActionState } from "@/lib/action";
import { btn } from "@/components/ui";
import { clearOwnPricesAction, uploadOwnPricesAction } from "./actions";

function UploadButton() {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} className={btn()}>
      <FileSpreadsheet size={16} /> {pending ? "Загружаю…" : "Загрузить"}
    </button>
  );
}

/** Загрузка прайса «Наша оценка» из Excel и скачивание шаблона. Видно только администраторам рынка. */
export function OwnPriceUpload({ hasPrices }: { hasPrices: boolean }) {
  const [state, action] = useActionState<ActionState, FormData>(uploadOwnPricesAction, undefined);
  const [clearState, clear] = useActionState<ActionState, FormData>(clearOwnPricesAction, undefined);
  const msg = state ?? clearState;
  return (
    <details className="mt-2" open={!hasPrices || !!msg}>
      <summary className="cursor-pointer text-sm font-medium text-blue-700">{hasPrices ? "Обновить прайс из Excel" : "Загрузить прайс из Excel"}</summary>
      <div className="mt-2 space-y-2">
        <a href="/market/own-prices/file" className={btn("secondary")}>
          <Download size={16} /> {hasPrices ? "Скачать текущий прайс" : "Скачать шаблон Excel"}
        </a>
        <p className="text-xs text-slate-500">
          Заполните файл: модель, память, состояние, рекомендуемая цена выкупа и рыночная стоимость. Новый файл полностью заменяет старый прайс.
        </p>
        <form action={action} className="flex flex-wrap items-center gap-2">
          <input type="file" name="file" accept=".xlsx,.csv" required className="block min-w-0 flex-1 text-sm text-slate-600" />
          <UploadButton />
        </form>
        {hasPrices && (
          <form action={clear}>
            <button onClick={(e) => !confirm("Удалить весь наш прайс?") && e.preventDefault()} className="text-xs text-red-700 hover:underline">
              Удалить прайс
            </button>
          </form>
        )}
        {msg?.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{msg.error}</p>}
        {msg?.ok && <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{msg.ok}</p>}
      </div>
    </details>
  );
}
