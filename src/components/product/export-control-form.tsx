"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { setExportControl } from "@/app/actions/export-control";
import { CountryPicker } from "@/components/common/country-picker";
import { EXPORT_CLASSES, type ExportClass } from "@/lib/export-control/rules";
import { EMBARGO_CHECKED_ON, EMBARGO_COUNTRIES } from "@/lib/export-control/embargo";
import { ADMIN_BUTTON, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";

export type ExportControlInitial = {
  exportClass: ExportClass;
  exportCodes: string;
  bannedCountries: string[];
  reviewCountries: string[];
  minAge: string;
  requiresLicense: boolean;
  requiresKyc: boolean;
  requiresEndUse: boolean;
  note: string;
};

/**
 * Блок «Экспортный контроль» (ТЗ WPP 9.3, слайс EG) глазами стюарда паспорта.
 *
 * Коды списков (ЕС 2021/821, ECCN США, SECO) — свободная строка, и это сказано рядом с
 * полем: своя таблица кодов отстала бы в тот же месяц, а частичная проверка отвергала бы
 * верный код (разборы DR и BN). Ограничения для покупателей здесь **объявляются**, а не
 * проверяются: платёжного шага с покупателем в проекте нет ни одного, и обещать проверку,
 * которой мы не делаем, нельзя.
 */
export function ExportControlForm({
  companyId,
  productId,
  initial,
}: {
  companyId: string;
  productId: string;
  initial: ExportControlInitial;
}) {
  const t = useTranslations("cabinetProducts.exportControl");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [cls, setCls] = useState<ExportClass>(initial.exportClass);
  const [codes, setCodes] = useState(initial.exportCodes);
  const [banned, setBanned] = useState<string[]>(initial.bannedCountries);
  const [review, setReview] = useState<string[]>(initial.reviewCountries);
  const [minAge, setMinAge] = useState(initial.minAge);
  const [license, setLicense] = useState(initial.requiresLicense);
  const [kyc, setKyc] = useState(initial.requiresKyc);
  const [endUse, setEndUse] = useState(initial.requiresEndUse);
  const [note, setNote] = useState(initial.note);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);

  function save() {
    setError(null);
    setSaved(null);
    startTransition(async () => {
      const r = await setExportControl({
        companyId,
        productId,
        exportClass: cls,
        exportCodes: codes,
        bannedCountries: banned,
        reviewCountries: review,
        minAge,
        requiresLicense: license,
        requiresKyc: kyc,
        requiresEndUse: endUse,
        note,
      });
      if (r.ok) {
        setSaved(r.offersChanged);
        router.refresh();
      } else setError(r.reason);
    });
  }

  const summary = [
    t(`class.${cls}.label`),
    banned.length ? t("summary.banned", { count: banned.length }) : null,
    review.length ? t("summary.review", { count: review.length }) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => setOpen(!open)} className={`${ADMIN_TILE_CHOICE} text-start`}>
        <span className="font-semibold">{t("heading")}</span>
        <span className="block text-[12.5px] text-muted leading-tight">{summary}</span>
      </button>

      {open ? (
        <div className="space-y-4 rounded-xl border border-border p-3">
          <p className="text-[12.5px] text-muted leading-tight">{t("intro")}</p>

          <div className="space-y-2">
            <span className="text-[12.5px] font-semibold">{t("class.label")}</span>
            <div className="grid gap-2">
              {EXPORT_CLASSES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCls(c)}
                  className={`${ADMIN_TILE_CHOICE} ${cls === c ? "border-accent" : ""}`}
                >
                  <span className="font-semibold">{t(`class.${c}.label`)}</span>
                  <span className="block text-[12.5px] text-muted leading-tight">{t(`class.${c}.hint`)}</span>
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[12.5px] font-semibold">{t("codes.label")}</span>
            <input
              value={codes}
              onChange={(e) => setCodes(e.target.value)}
              placeholder={t("codes.placeholder")}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
            <span className="block text-[12.5px] text-muted leading-tight">{t("codes.hint")}</span>
          </label>

          <CountryPicker
            value={banned}
            onChange={setBanned}
            label={t("banned.label")}
            hint={t("banned.hint")}
            searchPlaceholder={t("search")}
          />

          <CountryPicker
            value={review}
            onChange={setReview}
            label={t("review.label")}
            hint={t("review.hint")}
            searchPlaceholder={t("search")}
          />

          <div className="space-y-2">
            <span className="text-[12.5px] font-semibold">{t("buyer.label")}</span>
            <p className="text-[12.5px] text-muted leading-tight">{t("buyer.hint")}</p>
            <label className="block space-y-1">
              <span className="text-[12.5px]">{t("buyer.age")}</span>
              <input
                value={minAge}
                onChange={(e) => setMinAge(e.target.value)}
                inputMode="numeric"
                placeholder="18"
                className="w-28 rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <label className="flex items-start gap-2 text-[12.5px]">
              <input type="checkbox" checked={license} onChange={(e) => setLicense(e.target.checked)} className="mt-[3px]" />
              <span>{t("buyer.license")}</span>
            </label>
            <label className="flex items-start gap-2 text-[12.5px]">
              <input type="checkbox" checked={kyc} onChange={(e) => setKyc(e.target.checked)} className="mt-[3px]" />
              <span>{t("buyer.kyc")}</span>
            </label>
            <label className="flex items-start gap-2 text-[12.5px]">
              <input type="checkbox" checked={endUse} onChange={(e) => setEndUse(e.target.checked)} className="mt-[3px]" />
              <span>{t("buyer.endUse")}</span>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[12.5px] font-semibold">{t("note.label")}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder={t("note.placeholder")}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
          </label>

          <p className="text-[12.5px] text-muted leading-tight">
            {t("embargo", { list: EMBARGO_COUNTRIES.join(", "), date: EMBARGO_CHECKED_ON })}
          </p>
          <p className="text-[12.5px] text-muted leading-tight">{t("docs")}</p>

          <button type="button" disabled={pending} onClick={save} className={ADMIN_BUTTON}>
            {t("save")}
          </button>
          {saved !== null ? (
            <p className="text-[12.5px] font-semibold text-emerald-500">
              {saved > 0 ? t("savedWithOffers", { count: saved }) : t("saved")}
            </p>
          ) : null}
          {error ? <p className="text-[12.5px] font-semibold text-red-500">{t(`error.${error}`)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
