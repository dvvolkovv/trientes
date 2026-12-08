"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createProductVariant, setVariantValues } from "@/app/actions/product-variants";
import { CUSTOM_AXIS, MAX_VARIANTS, MAX_VARIANT_AXES, type VariantValue } from "@/lib/products/variants";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

export type AxisFieldView = {
  key: string;
  label: string;
  type: "text" | "number" | "select";
  unit?: string;
  options?: { value: string; label: string }[];
};

export type VariantRow = {
  id: string;
  slug: string;
  name: string;
  gtin: string | null;
  published: boolean;
  values: VariantValue[];
  valuesLabel: string;
  editHref: string;
  priceLabel: string | null;
};

/** Поле значения одной оси: вид решает шаблон, а не продавец. */
function AxisValueInput({
  field,
  value,
  onChange,
}: {
  field: AxisFieldView;
  value: string;
  onChange: (next: string) => void;
}) {
  if (field.type === "select" && field.options) {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT}>
        <option value="">—</option>
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      value={value}
      inputMode={field.type === "number" ? "decimal" : undefined}
      onChange={(e) => onChange(e.target.value)}
      className={INPUT}
      placeholder={field.unit ?? ""}
    />
  );
}

/**
 * Варианты модели в кабинете (ТЗ WPP 12.1), слайс DT.
 *
 * Набор осей задаёт первый вариант: пока вариантов нет, продавец выбирает оси плитками
 * (поля шаблона категории плюс «своя ось» с набранным названием — приём BV), дальше
 * спрашиваются только значения.
 */
export function VariantsManager({
  companyId,
  parentId,
  locale,
  axisFields,
  axes,
  rows,
  published,
}: {
  companyId: string;
  parentId: string;
  locale: string;
  axisFields: AxisFieldView[];
  /** Оси уже заведённых вариантов — пусто, если вариант будет первым. */
  axes: { key: string; label?: string; title: string }[];
  rows: VariantRow[];
  published: boolean;
}) {
  const t = useTranslations("cabinetProducts");
  const router = useRouter();
  const [picked, setPicked] = useState<{ key: string; label?: string }[]>(axes.map((a) => ({ key: a.key, label: a.label })));
  const [values, setValues] = useState<Record<string, string>>({});
  const [customLabels, setCustomLabels] = useState<Record<number, string>>({});
  const [gtin, setGtin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const axesFixed = axes.length > 0;
  const full = rows.length >= MAX_VARIANTS;

  const fieldOf = (key: string): AxisFieldView =>
    axisFields.find((f) => f.key === key) ?? { key, label: key, type: "text" };

  const slotKey = (axis: { key: string; label?: string }, index: number): string =>
    axis.key === CUSTOM_AXIS ? `${CUSTOM_AXIS}:${index}` : axis.key;

  function togglePicked(key: string) {
    setError(null);
    setPicked((prev) => {
      const at = prev.findIndex((p) => p.key === key);
      if (at >= 0) return prev.filter((_, i) => i !== at);
      if (prev.length >= MAX_VARIANT_AXES) return prev;
      return [...prev, { key }];
    });
  }

  function submit() {
    setError(null);
    const payload: VariantValue[] = picked.map((axis, index) => ({
      key: axis.key,
      label: axis.key === CUSTOM_AXIS ? (axes[index]?.label ?? customLabels[index] ?? "") : undefined,
      value: values[slotKey(axis, index)] ?? "",
    }));
    start(async () => {
      const res = await createProductVariant(companyId, parentId, { values: payload, gtin });
      if (!res.ok) {
        setError(t(`variants.error.${res.reason}`));
        return;
      }
      setValues({});
      setGtin("");
      router.refresh();
    });
  }

  return (
    <div>
      {rows.length > 0 ? (
        <ul className="mb-4 flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-[18px] border border-hairline bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">{row.valuesLabel}</p>
                  <p className="text-[12px] text-muted">
                    {row.gtin ? <span className="num">{row.gtin} · </span> : null}
                    {row.published ? t("variants.live") : t("variants.draftRow")}
                    {row.priceLabel ? <span className="num"> · {row.priceLabel}</span> : null}
                  </p>
                </div>
                {/* Две кнопки рядом не влезают в 280 px: у опубликованного варианта это
                    «Редактировать» и «Открыть», и строка уезжала вбок на девять пикселей
                    (живой замер слайса ET; e2e не ловил, потому что его вариант —
                    черновик, и второй кнопки у него нет). */}
                {/* Кнопки ряда несут `w-full` (правило вида AN), и две таких рядом дают
                    двойную ширину: на 280 px строка уезжала вбок на девять пикселей
                    (живой замер слайса ET). Поэтому каждая живёт в своей доле ряда, а
                    сам ряд занимает всю ширину карточки. */}
                <div className="flex w-full min-w-0 gap-2 sm:w-auto">
                  <div className="min-w-0 flex-1">
                    <Link href={row.editHref} className={ADMIN_BUTTON_SECONDARY}>
                      {t("edit")}
                    </Link>
                  </div>
                  {row.published ? (
                    <div className="min-w-0 flex-1">
                      <Link href={`/${locale}/product/${row.slug}`} className={ADMIN_BUTTON_SECONDARY}>
                        {t("openPassport")}
                      </Link>
                    </div>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-[13px] text-muted">{t("variants.empty")}</p>
      )}

      {full ? (
        <p className="text-[13px] text-muted">{t("variants.full", { max: MAX_VARIANTS })}</p>
      ) : (
        <div className="rounded-[18px] border border-hairline p-3">
          <h3 className="mb-2 text-sm font-semibold">{t("variants.addHeading")}</h3>
          {axesFixed ? (
            <p className="mb-3 text-[12px] text-muted">
              {t("variants.axesFixed", { axes: axes.map((a) => a.title).join(" · ") })}
            </p>
          ) : (
            <>
              <p className="mb-2 text-[12px] text-muted">{t("variants.pickAxes", { max: MAX_VARIANT_AXES })}</p>
              <div className="mb-3 grid grid-cols-2 gap-2">
                {[...axisFields, { key: CUSTOM_AXIS, label: t("variants.customAxis"), type: "text" as const }].map((field) => {
                  const on = picked.some((p) => p.key === field.key);
                  return (
                    <button
                      key={field.key}
                      type="button"
                      onClick={() => togglePicked(field.key)}
                      className={`${ADMIN_TILE_CHOICE} ${on ? "border-accent bg-accent/10" : ""}`}
                    >
                      {field.label}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="flex flex-col gap-3">
            {picked.map((axis, index) => {
              const field = fieldOf(axis.key);
              const key = slotKey(axis, index);
              const title = axesFixed ? (axes[index]?.title ?? field.label) : field.label;
              return (
                <div key={key}>
                  <label className={LABEL}>
                    {axis.key === CUSTOM_AXIS && !axesFixed ? t("variants.customAxis") : title}
                  </label>
                  {axis.key === CUSTOM_AXIS && !axesFixed ? (
                    <input
                      value={customLabels[index] ?? ""}
                      onChange={(e) => setCustomLabels((p) => ({ ...p, [index]: e.target.value }))}
                      className={`${INPUT} mb-2`}
                      placeholder={t("variants.customAxisPlaceholder")}
                    />
                  ) : null}
                  <AxisValueInput
                    field={field}
                    value={values[key] ?? ""}
                    onChange={(next) => setValues((p) => ({ ...p, [key]: next }))}
                  />
                </div>
              );
            })}

            {picked.length > 0 ? (
              <div>
                <label className={LABEL}>{t("variants.gtin")}</label>
                <input value={gtin} onChange={(e) => setGtin(e.target.value)} className={INPUT} inputMode="numeric" />
                <p className="mt-1 text-[11px] text-muted">{t("variants.gtinHint")}</p>
              </div>
            ) : null}
          </div>

          <p className="mt-3 text-[12px] text-muted">
            {published ? t("variants.goesLive") : t("variants.goesDraft")}
          </p>
          {error ? <p className="mt-2 text-[13px] text-accent">{error}</p> : null}
          <button type="button" onClick={submit} disabled={pending || picked.length === 0} className={`${ADMIN_BUTTON} mt-3`}>
            {pending ? t("saving") : t("variants.add")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Значения осей самого варианта. Удаления варианта нет (паспорт не удаляется, BB), а
 * опечатка в размере должна правиться — иначе единственный выход — завести рядом второй.
 */
export function VariantValuesForm({
  companyId,
  variantId,
  axes,
  axisFields,
  initial,
}: {
  companyId: string;
  variantId: string;
  axes: { key: string; label?: string; title: string }[];
  axisFields: AxisFieldView[];
  initial: VariantValue[];
}) {
  const t = useTranslations("cabinetProducts");
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(initial.map((v, i) => [v.key === CUSTOM_AXIS ? `${CUSTOM_AXIS}:${i}` : v.key, v.value])),
  );
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit() {
    setError(null);
    setInfo(null);
    const payload: VariantValue[] = axes.map((axis, index) => ({
      key: axis.key,
      label: axis.label,
      value: values[axis.key === CUSTOM_AXIS ? `${CUSTOM_AXIS}:${index}` : axis.key] ?? "",
    }));
    start(async () => {
      const res = await setVariantValues(companyId, variantId, payload);
      if (!res.ok) {
        setError(t(`variants.error.${res.reason}`));
        return;
      }
      setInfo(t("variants.saved"));
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {axes.map((axis, index) => {
        const field = axisFields.find((f) => f.key === axis.key) ?? { key: axis.key, label: axis.title, type: "text" as const };
        const key = axis.key === CUSTOM_AXIS ? `${CUSTOM_AXIS}:${index}` : axis.key;
        return (
          <div key={key}>
            <label className={LABEL}>{axis.title}</label>
            <AxisValueInput field={field} value={values[key] ?? ""} onChange={(next) => setValues((p) => ({ ...p, [key]: next }))} />
          </div>
        );
      })}
      {error ? <p className="text-[13px] text-accent">{error}</p> : null}
      {info ? <p className="text-[13px] text-muted">{info}</p> : null}
      <button type="button" onClick={submit} disabled={pending} className={ADMIN_BUTTON}>
        {pending ? t("saving") : t("variants.save")}
      </button>
    </div>
  );
}
