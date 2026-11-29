import { Field, Input, inputCls, Select } from "@/components/ui";
import { kopToInput } from "@/lib/money";
import { GroupPicker } from "@/components/group-picker";

type G = { id: string; name: string; parentId: string | null; salaryPercent?: number | null; salaryFixed?: number | null };
type P = {
  name?: string;
  sku?: string | null;
  barcode?: string | null;
  price?: number;
  repairPrice?: number | null;
  minPrice?: number | null;
  cost?: number;
  minQty?: number;
  prices?: { priceTypeId: string; value: number }[];
  groupId?: string | null;
  supplierId?: string | null;
  article?: string | null;
  unit?: string;
  warrantyDays?: number | null;
  country?: string | null;
  description?: string | null;
  isSerial?: boolean;
  isService?: boolean;
  salaryPercent?: number | null;
  salaryFixed?: number | null;
};

export function ProductFields({
  p = {},
  groups,
  suppliers,
  defaultGroupId,
  priceTypes = [],
  showCost = true,
  service,
}: {
  service?: boolean;
  showCost?: boolean;
  p?: P;
  groups: G[];
  suppliers: { id: string; name: string }[];
  defaultGroupId?: string;
  priceTypes?: { id: string; name: string }[];
}) {
  return (
    <>
      <Field label="Что это" hint="у работ и услуг нет остатков: они всегда доступны в продаже и не списываются со склада">
        <Select name="isService" defaultValue={(p.isService ?? service) ? "1" : ""}>
          <option value="">Товар — есть количество и остатки</option>
          <option value="1">Работа / услуга — без количества</option>
        </Select>
      </Field>
      <Field label="Название *">
        <Input name="name" required defaultValue={p.name} placeholder="Дисплей iPhone 11 (оригинал)" />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <div className="block">
          <span className="mb-1 block text-xs font-medium text-slate-500">Группа</span>
          <GroupPicker groups={groups} name="groupId" defaultValue={p.groupId ?? defaultGroupId ?? ""} create />
        </div>
        <Field label="Поставщик">
          <Select name="supplierId" defaultValue={p.supplierId ?? ""}>
            <option value="">—</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Код">
          <Input name="sku" defaultValue={p.sku ?? ""} />
        </Field>
        <Field label="Артикул">
          <Input name="article" defaultValue={p.article ?? ""} />
        </Field>
        <Field label="Штрихкод" hint={p.name ? undefined : "пусто — создадим сами"}>
          <Input name="barcode" defaultValue={p.barcode ?? ""} placeholder="отсканируйте или оставьте пустым" />
        </Field>
        <Field label="Розничная цена, ₽ *" hint="для продажи">
          <Input name="price" inputMode="decimal" required defaultValue={kopToInput(p.price)} />
        </Field>
        <Field label="Ремонтная цена, ₽" hint="подставляется в заказ">
          <Input name="repairPrice" inputMode="decimal" defaultValue={kopToInput(p.repairPrice)} />
        </Field>
        <Field label="Минимальная цена, ₽" hint="дешевле продать нельзя">
          <Input name="minPrice" inputMode="decimal" defaultValue={kopToInput(p.minPrice)} />
        </Field>
        {showCost && (
          <Field label="Закупочная цена, ₽" hint="средняя, меняется при поступлении">
            <Input name="cost" inputMode="decimal" defaultValue={p.cost ? kopToInput(p.cost) : ""} />
          </Field>
        )}
        {priceTypes.map((t) => (
          <Field key={t.id} label={`${t.name}, ₽`}>
            <Input name={`pt_${t.id}`} inputMode="decimal" defaultValue={kopToInput(p.prices?.find((x) => x.priceTypeId === t.id)?.value ?? null)} />
          </Field>
        ))}
        <Field label="Мин. остаток, шт" hint="ниже — «заканчивается»">
          <Input name="minQty" inputMode="numeric" defaultValue={p.minQty || ""} />
        </Field>
        <Field label="Ед. измерения">
          <Input name="unit" defaultValue={p.unit ?? "шт"} />
        </Field>
        <Field label="Гарантия, дней">
          <Input name="warrantyDays" inputMode="numeric" defaultValue={p.warrantyDays ?? ""} />
        </Field>
        <Field label="Страна">
          <Input name="country" defaultValue={p.country ?? ""} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Зарплата (%)" hint="пусто — по группе или из карточки сотрудника">
          <Input name="salaryPercent" inputMode="decimal" defaultValue={p.salaryPercent != null ? kopToInput(p.salaryPercent) : ""} placeholder="Из карточки сотрудника" />
        </Field>
        <Field label="Зарплата (₽)" hint="за единицу товара">
          <Input name="salaryFixed" inputMode="decimal" defaultValue={p.salaryFixed != null ? kopToInput(p.salaryFixed) : ""} placeholder="Из карточки сотрудника" />
        </Field>
      </div>
      <Field label="Характеристики" hint="память, цвет, состояние, комплект">
        <textarea name="description" rows={2} defaultValue={p.description ?? ""} className={inputCls} />
      </Field>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" name="isSerial" value="1" defaultChecked={p.isSerial} /> Серийный товар (IMEI / S/N)
      </label>
    </>
  );
}
