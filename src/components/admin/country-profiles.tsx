"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { COUNTRIES } from "@/lib/countries";
import { SUPPORTED_LOCALES, intlLocale } from "@/lib/locales";
import { REQUIRABLE_MARKS } from "@/lib/country/marks";
import { UNIT_SYSTEMS } from "@/lib/country/profile";
import {
  BOOKKEEPING_KINDS,
  RECEIPT_FIELDS,
  VAT_FILINGS,
  type CountryTaxRate,
} from "@/lib/tax/country-tax";
import { BUSINESS_ACTIVITIES } from "@/lib/modules/registry";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TILE, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { saveCountryProfile } from "@/app/actions/country-profiles";
import { useCountryName } from "@/components/common/country-names";

/**
 * Страновые профили глазами владельца (ТЗ WPP 17, слайс EP). Один экран: профилей
 * десятки, у каждого шесть требований, и прятать их за переходами значило бы заставлять
 * искать страну, у которой забыли знак.
 *
 * Знаки сертификации — **из реестра в коде** (`CE` это имя собственное и переводу не
 * подлежит), числа и галочки — из базы: их владелец меняет без выкладки (деление DX).
 */

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

export type ProfileRow = {
  country: string;
  active: boolean;
  requiredMarks: string[];
  requiredLanguages: string[];
  requiresHsCode: boolean;
  requiresOrigin: boolean;
  minReturnDays: number | null;
  minWarrantyMonths: number | null;
  unitSystem: string;
  cryptoRestricted: boolean;
  note: string | null;
  reviewedOn: string | null;
  reviewedNote: string | null;
  rulesChangedAt: string | null;
  tasksSweptAt: string | null;
  /** Налоговая часть (слайс HA): её заполняют вместе с налоговым консультантом страны. */
  taxRates: CountryTaxRate[];
  taxRegimeSuggested: string | null;
  taxCurrency: string | null;
  smallBusinessLimit: number | null;
  smallBusinessNote: string | null;
  ossLimit: number | null;
  cashRegisterLimit: number | null;
  bookkeeping: string | null;
  bookkeepingLimit: number | null;
  vatFiling: string | null;
  filingNote: string | null;
  receiptFields: string[];
  taxReviewedOn: string | null;
  taxReviewedNote: string | null;
};

type Draft = {
  country: string;
  active: boolean;
  requiredMarks: string[];
  requiredLanguages: string[];
  requiresHsCode: boolean;
  requiresOrigin: boolean;
  minReturnDays: string;
  minWarrantyMonths: string;
  unitSystem: string;
  cryptoRestricted: boolean;
  note: string;
  reviewedOn: string;
  reviewedNote: string;
  taxRates: { percent: string; activities: string[] }[];
  taxRegimeSuggested: string;
  taxCurrency: string;
  smallBusinessLimit: string;
  smallBusinessNote: string;
  ossLimit: string;
  cashRegisterLimit: string;
  bookkeeping: string;
  bookkeepingLimit: string;
  vatFiling: string;
  filingNote: string;
  receiptFields: string[];
  taxReviewedOn: string;
  taxReviewedNote: string;
};

function draftFrom(row: ProfileRow | null, country: string): Draft {
  return {
    country: row?.country ?? country,
    active: row ? row.active : true,
    requiredMarks: row ? [...row.requiredMarks] : [],
    requiredLanguages: row ? [...row.requiredLanguages] : [],
    requiresHsCode: row?.requiresHsCode ?? false,
    requiresOrigin: row?.requiresOrigin ?? false,
    minReturnDays: row?.minReturnDays ? String(row.minReturnDays) : "",
    minWarrantyMonths: row?.minWarrantyMonths ? String(row.minWarrantyMonths) : "",
    unitSystem: row?.unitSystem ?? "METRIC",
    cryptoRestricted: row?.cryptoRestricted ?? false,
    note: row?.note ?? "",
    reviewedOn: row?.reviewedOn ? row.reviewedOn.slice(0, 10) : "",
    reviewedNote: row?.reviewedNote ?? "",
    taxRates: row ? row.taxRates.map((r) => ({ percent: String(r.percent), activities: [...r.activities] })) : [],
    taxRegimeSuggested: row?.taxRegimeSuggested ?? "",
    taxCurrency: row?.taxCurrency ?? "",
    smallBusinessLimit: row?.smallBusinessLimit ? String(row.smallBusinessLimit) : "",
    smallBusinessNote: row?.smallBusinessNote ?? "",
    ossLimit: row?.ossLimit ? String(row.ossLimit) : "",
    cashRegisterLimit: row?.cashRegisterLimit ? String(row.cashRegisterLimit) : "",
    bookkeeping: row?.bookkeeping ?? "",
    bookkeepingLimit: row?.bookkeepingLimit ? String(row.bookkeepingLimit) : "",
    vatFiling: row?.vatFiling ?? "",
    filingNote: row?.filingNote ?? "",
    receiptFields: row ? [...row.receiptFields] : [],
    taxReviewedOn: row?.taxReviewedOn ? row.taxReviewedOn.slice(0, 10) : "",
    taxReviewedNote: row?.taxReviewedNote ?? "",
  };
}

export function CountryProfiles({ rows, locale }: { rows: ProfileRow[]; locale: string }) {
  const t = useTranslations("admin.countryProfiles");
  const countryLabel = useCountryLabel();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const known = new Set(rows.map((r) => r.country));

  return (
    <div className="space-y-4">
      {rows.map((row) => (
        <div key={row.country} className={ADMIN_TILE}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold">
                {countryLabel(row.country, COUNTRIES.find((c) => c.code === row.country)?.name ?? row.country)} ·{" "}
                {row.country}
              </div>
              <div className="text-[12px] text-muted break-words">
                {row.active ? t("stateActive") : t("stateInactive")}
                {row.requiredMarks.length ? ` · ${row.requiredMarks.join(", ")}` : ""}
                {row.requiredLanguages.length ? ` · ${row.requiredLanguages.join(", ")}` : ""}
                {row.requiresHsCode ? ` · HS` : ""}
                {row.taxRates.length ? ` · ${row.taxRates.map((r) => `${r.percent}%`).join(" / ")}` : ""}
              </div>
              <div className="text-[12px] text-muted">
                {row.reviewedOn
                  ? t("reviewedOn", { date: new Date(row.reviewedOn).toLocaleDateString(intlLocale(locale)) })
                  : t("notReviewed")}
              </div>
            </div>
            <button type="button" onClick={() => setOpen(open === row.country ? null : row.country)} className={ADMIN_BUTTON_SECONDARY}>
              {open === row.country ? t("close") : t("edit")}
            </button>
          </div>
          {open === row.country ? <ProfileForm row={row} onDone={() => setOpen(null)} /> : null}
        </div>
      ))}

      {adding ? (
        <div className={ADMIN_TILE}>
          <ProfileForm
            row={null}
            taken={known}
            onDone={() => setAdding(false)}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className={ADMIN_BUTTON}>
          {t("add")}
        </button>
      )}
    </div>
  );
}

/** Имя страны на языке страницы (то же правило, что в форме паспорта). */
function useCountryLabel() {
  const name = useCountryName();
  return (code: string, fallback: string) => name(code) || fallback;
}

function ProfileForm({
  row,
  taken,
  onDone,
}: {
  row: ProfileRow | null;
  taken?: Set<string>;
  onDone: () => void;
}) {
  const t = useTranslations("admin.countryProfiles");
  const countryLabel = useCountryLabel();
  const [d, setD] = useState<Draft>(draftFrom(row, ""));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setD((prev) => ({ ...prev, [key]: value }));

  function addRate() {
    setD((prev) => ({ ...prev, taxRates: [...prev.taxRates, { percent: "", activities: [] }] }));
  }

  function removeRate(i: number) {
    setD((prev) => ({ ...prev, taxRates: prev.taxRates.filter((_, idx) => idx !== i) }));
  }

  function setRate(i: number, patch: Partial<{ percent: string; activities: string[] }>) {
    setD((prev) => ({
      ...prev,
      taxRates: prev.taxRates.map((r, idx) => (idx === i ? { ...r, ...patch } : r)),
    }));
  }

  function toggleRateActivity(i: number, activity: string) {
    setD((prev) => ({
      ...prev,
      taxRates: prev.taxRates.map((r, idx) =>
        idx === i
          ? {
              ...r,
              activities: r.activities.includes(activity)
                ? r.activities.filter((a) => a !== activity)
                : [...r.activities, activity],
            }
          : r,
      ),
    }));
  }

  function toggle(list: "requiredMarks" | "requiredLanguages" | "receiptFields", key: string) {
    const next = d[list].includes(key) ? d[list].filter((k) => k !== key) : [...d[list], key];
    set(list, next);
  }

  function submit() {
    setError(null);
    setSaved(null);
    start(async () => {
      const res = await saveCountryProfile({
        ...d,
        minReturnDays: d.minReturnDays,
        minWarrantyMonths: d.minWarrantyMonths,
      });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      // Говорим, разнесутся ли задачи: правка требований — это работа у продавцов, и
      // владелец должен знать, что он только что её создал.
      setSaved(res.rulesChanged ? "rules" : "saved");
      if (!row) onDone();
    });
  }

  return (
    <div className="mt-4 space-y-4">
      {!row ? (
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.country")}</span>
          <select value={d.country} onChange={(e) => set("country", e.target.value)} className={INPUT}>
            <option value="">—</option>
            {COUNTRIES.filter((c) => !taken?.has(c.code)).map((c) => (
              <option key={c.code} value={c.code}>
                {countryLabel(c.code, c.name)} · {c.code}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <section className="space-y-2">
        <span className={LABEL}>{t("field.requiredMarks")}</span>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {REQUIRABLE_MARKS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => toggle("requiredMarks", m)}
              aria-pressed={d.requiredMarks.includes(m)}
              className={`${ADMIN_TILE_CHOICE} ${d.requiredMarks.includes(m) ? "border-accent" : ""}`}
            >
              {m}
            </button>
          ))}
        </div>
        <span className="block text-[11px] text-muted">{t("marksHint")}</span>
      </section>

      <section className="space-y-2">
        <span className={LABEL}>{t("field.requiredLanguages")}</span>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {SUPPORTED_LOCALES.map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => toggle("requiredLanguages", l)}
              aria-pressed={d.requiredLanguages.includes(l)}
              className={`${ADMIN_TILE_CHOICE} ${d.requiredLanguages.includes(l) ? "border-accent" : ""}`}
            >
              {l}
            </button>
          ))}
        </div>
        <span className="block text-[11px] text-muted">{t("languagesHint")}</span>
      </section>

      <div className="grid md:grid-cols-2 gap-4">
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.minReturnDays")}</span>
          <input value={d.minReturnDays} onChange={(e) => set("minReturnDays", e.target.value)} className={INPUT} inputMode="numeric" />
          <span className="block text-[11px] text-muted">{t("emptyMeansUnknown")}</span>
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.minWarrantyMonths")}</span>
          <input
            value={d.minWarrantyMonths}
            onChange={(e) => set("minWarrantyMonths", e.target.value)}
            className={INPUT}
            inputMode="numeric"
          />
          <span className="block text-[11px] text-muted">{t("emptyMeansUnknown")}</span>
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.unitSystem")}</span>
          <select value={d.unitSystem} onChange={(e) => set("unitSystem", e.target.value)} className={INPUT}>
            {UNIT_SYSTEMS.map((u) => (
              <option key={u} value={u}>
                {t(`unit.${u}`)}
              </option>
            ))}
          </select>
          <span className="block text-[11px] text-muted">{t("unitHint")}</span>
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.reviewedOn")}</span>
          <input type="date" value={d.reviewedOn} onChange={(e) => set("reviewedOn", e.target.value)} className={INPUT} />
          <span className="block text-[11px] text-muted">{t("reviewHint")}</span>
        </label>
      </div>

      <div className="space-y-2">
        {([
          ["requiresHsCode", t("field.requiresHsCode")],
          ["requiresOrigin", t("field.requiresOrigin")],
          ["cryptoRestricted", t("field.cryptoRestricted")],
          ["active", t("field.active")],
        ] as const).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={d[key]} onChange={(e) => set(key, e.target.checked)} />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <section className="space-y-3 rounded-[14px] border border-hairline bg-bg-tint p-3">
        <div>
          <span className={LABEL}>{t("tax.title")}</span>
          <p className="mt-1 text-[11.5px] leading-snug text-muted">{t("tax.subtitle")}</p>
        </div>

        <div className="space-y-2">
          <span className={LABEL}>{t("tax.rates")}</span>
          {d.taxRates.map((rate, i) => (
            <div key={i} className="space-y-2 rounded-[12px] border border-hairline bg-card p-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={rate.percent}
                  onChange={(e) => setRate(i, { percent: e.target.value })}
                  className={`${INPUT} max-w-[7rem]`}
                  inputMode="decimal"
                  placeholder="20"
                  aria-label={t("tax.ratePercent")}
                />
                <span className="text-[12px] text-muted">%</span>
                <button type="button" onClick={() => removeRate(i)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("tax.removeRate")}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {BUSINESS_ACTIVITIES.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleRateActivity(i, a)}
                    aria-pressed={rate.activities.includes(a)}
                    className={`${ADMIN_TILE_CHOICE} ${rate.activities.includes(a) ? "border-accent" : ""}`}
                  >
                    {t(`tax.activity.${a}`)}
                  </button>
                ))}
              </div>
              <span className="block text-[11px] text-muted">{t("tax.generalHint")}</span>
            </div>
          ))}
          <button type="button" onClick={addRate} className={ADMIN_BUTTON_SECONDARY}>
            {t("tax.addRate")}
          </button>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.regime")}</span>
            <select
              value={d.taxRegimeSuggested}
              onChange={(e) => set("taxRegimeSuggested", e.target.value)}
              className={INPUT}
            >
              <option value="">{t("tax.regimeNone")}</option>
              <option value="VAT">{t("tax.regimeVat")}</option>
              <option value="NOT_VAT">{t("tax.regimeNotVat")}</option>
            </select>
            <span className="block text-[11px] text-muted">{t("tax.regimeHint")}</span>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.currency")}</span>
            <input
              value={d.taxCurrency}
              onChange={(e) => set("taxCurrency", e.target.value)}
              className={INPUT}
              placeholder="EUR"
            />
            <span className="block text-[11px] text-muted">{t("tax.currencyHint")}</span>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.smallBusinessLimit")}</span>
            <input
              value={d.smallBusinessLimit}
              onChange={(e) => set("smallBusinessLimit", e.target.value)}
              className={INPUT}
              inputMode="numeric"
            />
            <span className="block text-[11px] text-muted">{t("emptyMeansUnknown")}</span>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.ossLimit")}</span>
            <input value={d.ossLimit} onChange={(e) => set("ossLimit", e.target.value)} className={INPUT} inputMode="numeric" />
            <span className="block text-[11px] text-muted">{t("emptyMeansUnknown")}</span>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.cashRegisterLimit")}</span>
            <input
              value={d.cashRegisterLimit}
              onChange={(e) => set("cashRegisterLimit", e.target.value)}
              className={INPUT}
              inputMode="numeric"
            />
            <span className="block text-[11px] text-muted">{t("tax.cashRegisterHint")}</span>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.bookkeeping")}</span>
            <select value={d.bookkeeping} onChange={(e) => set("bookkeeping", e.target.value)} className={INPUT}>
              <option value="">{t("tax.regimeNone")}</option>
              {BOOKKEEPING_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`tax.bookkeepingKind.${k}`)}
                </option>
              ))}
            </select>
            <span className="block text-[11px] text-muted">{t("tax.bookkeepingHint")}</span>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.bookkeepingLimit")}</span>
            <input
              value={d.bookkeepingLimit}
              onChange={(e) => set("bookkeepingLimit", e.target.value)}
              className={INPUT}
              inputMode="numeric"
            />
            <span className="block text-[11px] text-muted">{t("emptyMeansUnknown")}</span>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.vatFiling")}</span>
            <select value={d.vatFiling} onChange={(e) => set("vatFiling", e.target.value)} className={INPUT}>
              <option value="">{t("tax.regimeNone")}</option>
              {VAT_FILINGS.map((f) => (
                <option key={f} value={f}>
                  {t(`tax.filing.${f}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("tax.taxReviewedOn")}</span>
            <input
              type="date"
              value={d.taxReviewedOn}
              onChange={(e) => set("taxReviewedOn", e.target.value)}
              className={INPUT}
            />
            <span className="block text-[11px] text-muted">{t("tax.reviewHint")}</span>
          </label>
        </div>

        <section className="space-y-2">
          <span className={LABEL}>{t("tax.receiptFields")}</span>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {RECEIPT_FIELDS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => toggle("receiptFields", f)}
                aria-pressed={d.receiptFields.includes(f)}
                className={`${ADMIN_TILE_CHOICE} ${d.receiptFields.includes(f) ? "border-accent" : ""}`}
              >
                {t(`tax.receiptField.${f}`)}
              </button>
            ))}
          </div>
          <span className="block text-[11px] text-muted">{t("tax.receiptHint")}</span>
        </section>

        <label className="block space-y-1">
          <span className={LABEL}>{t("tax.smallBusinessNote")}</span>
          <input
            value={d.smallBusinessNote}
            onChange={(e) => set("smallBusinessNote", e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("tax.filingNote")}</span>
          <input value={d.filingNote} onChange={(e) => set("filingNote", e.target.value)} className={INPUT} />
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("tax.taxReviewedNote")}</span>
          <input
            value={d.taxReviewedNote}
            onChange={(e) => set("taxReviewedNote", e.target.value)}
            className={INPUT}
          />
        </label>
      </section>

      <label className="block space-y-1">
        <span className={LABEL}>{t("field.note")}</span>
        <textarea value={d.note} onChange={(e) => set("note", e.target.value)} rows={3} className={INPUT} />
        <span className="block text-[11px] text-muted">{t("noteHint")}</span>
      </label>

      <label className="block space-y-1">
        <span className={LABEL}>{t("field.reviewedNote")}</span>
        <input value={d.reviewedNote} onChange={(e) => set("reviewedNote", e.target.value)} className={INPUT} />
      </label>

      {error ? <p className="text-sm text-danger">{t(`error.${error}`)}</p> : null}
      {saved ? <p className="text-sm text-accent">{t(saved === "rules" ? "savedRules" : "saved")}</p> : null}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={submit} disabled={pending} className={ADMIN_BUTTON}>
          {t("save")}
        </button>
        <button type="button" onClick={onDone} className={ADMIN_BUTTON_SECONDARY}>
          {t("close")}
        </button>
      </div>
    </div>
  );
}
