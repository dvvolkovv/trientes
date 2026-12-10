"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { setCompanyTaxRegime } from "@/app/actions/company-docs";
import { TAX_REGIMES, countryTaxHint, type TaxRegime } from "@/lib/tax/vat";

/**
 * Налоговый режим продавца (слайс DR, ТЗ § 17).
 *
 * Выбор плитками, а не списком: правило вида одно на кабинет (`admin-ui.ts` в AN) —
 * действие это кнопка под палец, а не подчёркнутое слово. Режим сильнее ставки позиции,
 * и это сказано на экране: снялся с учёта — чек перестаёт печатать НДС сразу, даже если
 * у предложений остались ставки.
 *
 * Платформа налоговых консультаций не даёт, и строка об этом стоит рядом, а не спрятана:
 * ставка по стране и товару — вопрос к бухгалтеру продавца, а не к нам.
 */
export function TaxRegimeForm({
  companyId,
  initial,
  countryCode,
  taxNumber,
}: {
  companyId: string;
  initial: TaxRegime;
  countryCode: string | null;
  taxNumber: string | null;
}) {
  const t = useTranslations("business.tax");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState<TaxRegime>(initial);
  const [err, setErr] = useState<string | null>(null);
  const hint = countryTaxHint(countryCode);

  function pick(next: TaxRegime) {
    if (next === value) return;
    const prev = value;
    setValue(next);
    setErr(null);
    start(async () => {
      const res = await setCompanyTaxRegime(companyId, next);
      if (res.ok) router.refresh();
      else {
        setValue(prev);
        setErr(t("err"));
      }
    });
  }

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-[13px] uppercase tracking-[0.2em] text-muted">{t("title")}</h2>
        <p className="mt-1 text-[12px] leading-snug text-muted">{t("subtitle")}</p>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {TAX_REGIMES.map((regime) => {
          const on = value === regime;
          return (
            <button
              key={regime}
              type="button"
              disabled={pending}
              aria-pressed={on}
              onClick={() => pick(regime)}
              className={`flex min-h-[48px] flex-col justify-center gap-0.5 rounded-[14px] border px-3 py-2 text-start text-[13px] transition-colors ${
                on ? "border-accent bg-accent/10" : "border-hairline bg-bg-tint text-muted"
              }`}
            >
              <span className="font-semibold">{t(`regime.${regime}`)}</span>
              <span className="text-[11.5px] leading-snug text-muted">{t(`regimeHint.${regime}`)}</span>
            </button>
          );
        })}
      </div>

      {/* Номер плательщика печатается в документе с НДС: документ обязан называть
          плательщика. Поле его — в реквизитах (слайс BV), и здесь только видно, есть
          ли он: требовать его формой значило бы запереть сохранение режима. */}
      {value === "VAT" ? (
        <p className="text-[12px] leading-snug text-muted">
          {taxNumber ? `${t("numberOn")}: ${taxNumber}` : t("numberMissing")}
        </p>
      ) : null}

      {value === "VAT" && hint ? (
        <p className="text-[11.5px] leading-snug text-muted">
          {t("ratesHint", { rates: hint.rates.map((r) => `${r} %`).join(" · "), date: hint.checkedOn })}
        </p>
      ) : null}

      <p className="text-[11.5px] leading-snug text-muted">{t("disclaimer")}</p>
      {err ? <p className="text-[12px] text-danger">{err}</p> : null}
    </section>
  );
}
