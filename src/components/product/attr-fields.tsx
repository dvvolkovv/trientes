"use client";

import { attrOptionLabel, attrUnitLabel } from "@/lib/products/attr-label";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { templateFor, type AttrField } from "@/lib/products/templates";
import type { ProductFormValues } from "@/lib/products/form-values";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

/**
 * Характеристики по шаблону типа и категории (ТЗ WPP, шаг 5 мастера), слайс DG.
 *
 * Поля шаблона — подписанные поля с подсказанной единицей, а не три пустых прямоугольника
 * «ключ / значение / единица»: продавец не должен угадывать, чего от него ждут, и три
 * продавца одной футболки не должны написать «размер», «Размер» и «size».
 *
 * Свободные пары **остаются** ниже, своим разделом: шаблон задаёт начало, а не потолок —
 * у кабеля и у сыра общих колонок не бывает (решение BB).
 */
/**
 * Своя пара поверх шаблона. Отдельным куском, а не тремя полями в общей форме: это
 * хвост, и он не должен выглядеть так же обязательно, как поля шаблона.
 */
function AddExtra({
  onAdd,
  labels,
}: {
  onAdd: (row: { key: string; value: string; unit?: string }) => void;
  labels: { key: string; value: string; unit: string; add: string };
}) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState("");
  const ready = key.trim().length > 0 && value.trim().length > 0;
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      <input value={key} onChange={(e) => setKey(e.target.value)} placeholder={labels.key} className={`${INPUT} flex-1 min-w-[120px]`} />
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={labels.value} className={`${INPUT} flex-1 min-w-[120px]`} />
      <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder={labels.unit} className={`${INPUT} w-24`} />
      <button
        type="button"
        disabled={!ready}
        onClick={() => {
          const row = unit.trim() ? { key: key.trim(), value: value.trim(), unit: unit.trim() } : { key: key.trim(), value: value.trim() };
          onAdd(row);
          setKey("");
          setValue("");
          setUnit("");
        }}
        className="h-12 px-4 rounded-md border border-hairline text-sm disabled:opacity-40"
      >
        {labels.add}
      </button>
    </div>
  );
}

export function AttrFields({
  kind,
  category,
  attributes,
  onChange,
  rubricFields = [],
}: {
  kind: string;
  category: string;
  attributes: ProductFormValues["attributes"];
  onChange: (next: ProductFormValues["attributes"]) => void;
  /** Шаблон выбранного направления справочника (слайс DX) — он сильнее категории. */
  rubricFields?: readonly AttrField[];
}) {
  const t = useTranslations("products");
  const fields = templateFor(kind, category, rubricFields);
  const keys = new Set(fields.map((f) => f.key));
  const extras = attributes.filter((a) => !keys.has(a.key));

  const valueOf = (key: string) => attributes.find((a) => a.key === key)?.value ?? "";

  function setField(field: AttrField, value: string) {
    const rest = attributes.filter((a) => a.key !== field.key);
    // Пустое значение убирает строку вовсе: «размер: » это не характеристика.
    const next = value.trim()
      ? [...rest, field.unit ? { key: field.key, value, unit: field.unit } : { key: field.key, value }]
      : rest;
    // Порядок шаблона важнее порядка набора: так таблица на карточке читается одинаково
    // у всех продавцов.
    const ordered = fields
      .map((f) => next.find((a) => a.key === f.key))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
    onChange([...ordered, ...next.filter((a) => !keys.has(a.key))]);
  }

  return (
    <div className="space-y-3">
      {fields.map((f) => (
        <label key={f.key} className="block space-y-1">
          <span className={LABEL}>
            {/* Своё поле справочника (слайс DX) приходит с названием словами: перевода
                по ключу у него нет и быть не может — так и сказано администратору. */}
            {f.label ?? t(`attr.${f.key}`)}
            {f.unit ? <span className="normal-case tracking-normal text-muted"> · {attrUnitLabel(t, f.unit)}</span> : null}
          </span>
          {f.type === "select" ? (
            <select value={valueOf(f.key)} onChange={(e) => setField(f, e.target.value)} className={INPUT}>
              <option value="">{t("attrNotSet")}</option>
              {(f.options ?? []).map((o) => (
                <option key={o} value={o}>
                  {f.label ? o : attrOptionLabel(t, f.key, o)}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={valueOf(f.key)}
              onChange={(e) => setField(f, e.target.value)}
              inputMode={f.type === "number" ? "decimal" : undefined}
              className={INPUT}
              maxLength={400}
            />
          )}
        </label>
      ))}

      <AddExtra
        onAdd={(row) => onChange([...attributes.filter((a) => a.key !== row.key), row])}
        labels={{ key: t("attrKeyPlaceholder"), value: t("attrValuePlaceholder"), unit: t("attrUnitPlaceholder"), add: t("attrAdd") }}
      />

      {extras.length > 0 ? (
        <div className="space-y-2 pt-2">
          <span className={LABEL}>{t("attrExtra")}</span>
          {extras.map((a) => (
            <div key={a.key} className="flex items-center gap-2 text-sm">
              <span className="text-muted">{a.key}</span>
              <span className="num">{a.unit ? `${a.value} ${a.unit}` : a.value}</span>
              <button
                type="button"
                onClick={() => onChange(attributes.filter((x) => x.key !== a.key))}
                className="ms-auto h-12 px-3 rounded-md border border-hairline"
                aria-label={t("attrRemove")}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
