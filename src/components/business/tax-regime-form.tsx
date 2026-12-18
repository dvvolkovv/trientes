"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { intlLocale } from "@/lib/locales";
import { setCompanyTaxRegime } from "@/app/actions/company-docs";
import { TAX_REGIMES, type TaxRegime } from "@/lib/tax/vat";
import { regimeNeedsReview } from "@/lib/tax/country-tax";
import type { CountryTaxView } from "@/lib/tax/company-tax-read";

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
 *
 * Слайс HA добавил сюда **закладки страны**: предложенный режим, ставки по видам
 * деятельности этой компании, вид учёта, периоды и пороги. Они ничего не меняют сами —
 * расхождение помечается словами «требует проверки» (ровно нестыковка из ТЗ), а решает
 * бухгалтер продавца.
 */
export function TaxRegimeForm({
  companyId,
  initial,
  countryCode,
  taxNumber,
  country,
}: {
  companyId: string;
  initial: TaxRegime;
  countryCode: string | null;
  taxNumber: string | null;
  country: CountryTaxView | null;
}) {
  const t = useTranslations("business.tax");
  const locale = useLocale();
  const router = useRouter();
  // Числа порогов — записью языка страницы: «15,000 EUR» на русском экране читается как
  // чужая запись (дефект того же рода, что цены без локального разделителя в EQ).
  const money = (value: number) => new Intl.NumberFormat(intlLocale(locale)).format(value);
  const [pending, start] = useTransition();
  const [value, setValue] = useState<TaxRegime>(initial);
  const [err, setErr] = useState<string | null>(null);
  // Подсказка ставок приходит с сервера: профиль страны старше реестра в коде, и автор
  // правила один (`taxRateHints`). Нет профиля — реестр, нет и его — подсказки нет вовсе.
  const hint = country?.rateHint ?? null;
  const needsReview = regimeNeedsReview(value, country?.regime ?? null);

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

      {/* Строка «обычные ставки» нужна там, где профиля страны нет и числа берутся из
          запасного реестра. Есть профиль — ставки стоят ниже по видам деятельности, и
          две строки об одном читались бы как спор (правило CV, поймано живым прогоном). */}
      {value === "VAT" && hint && !country?.hasProfile ? (
        <p className="text-[11.5px] leading-snug text-muted">
          {hint.checkedOn
            ? t("ratesHint", { rates: hint.rates.map((r) => `${r} %`).join(" · "), date: hint.checkedOn })
            : // Прочерк вместо даты читается как ошибка: у подсказки без проверенной даты
              // свои слова (поймано живым прогоном HA).
              t("ratesHintNoDate", { rates: hint.rates.map((r) => `${r} %`).join(" · ") })}
        </p>
      ) : null}

      {country?.hasProfile ? (
        <section className="space-y-2 rounded-[14px] border border-hairline bg-bg-tint p-3">
          <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("profile.title")}</h3>

          {country.regime ? (
            <p className="text-[12.5px] leading-snug">
              {t("profile.regime", { regime: t(`regime.${country.regime}`) })}
            </p>
          ) : null}

          {needsReview ? <p className="text-[12.5px] leading-snug text-danger">{t("profile.needsReview")}</p> : null}

          {country.activities.length ? (
            <ul className="space-y-1 text-[12.5px] leading-snug">
              {country.activities.map((a) => (
                <li key={a.activity}>
                  {t(`profile.activity.${a.activity}`)}:{" "}
                  <span className="num">{a.percent === null ? "—" : `${a.percent} %`}</span>
                  {a.percent === null ? ` · ${t("profile.rateUnknown")}` : ""}
                </li>
              ))}
            </ul>
          ) : country.generalRate !== null ? (
            <p className="text-[12.5px] leading-snug">
              {t("profile.generalRate", { rate: String(country.generalRate) })}
            </p>
          ) : null}

          <ul className="space-y-1 text-[11.5px] leading-snug text-muted">
            {country.smallBusinessLimit !== null ? (
              <li>
                {t("profile.smallBusiness", {
                  amount: money(country.smallBusinessLimit),
                  currency: country.currency ?? "",
                })}
                {country.smallBusinessNote ? ` · ${country.smallBusinessNote}` : ""}
              </li>
            ) : null}
            {country.cashRegisterLimit !== null ? (
              <li>
                {t("profile.cashRegister", {
                  amount: money(country.cashRegisterLimit),
                  currency: country.currency ?? "",
                })}
              </li>
            ) : null}
            {country.ossLimit !== null ? (
              <li>
                {t("profile.oss", {
                  amount: money(country.ossLimit),
                  currency: country.currency ?? "",
                })}
              </li>
            ) : null}
            {country.bookkeeping ? (
              <li>
                {t("profile.bookkeeping", { kind: t(`profile.bookkeepingKind.${country.bookkeeping}`) })}
                {country.bookkeepingLimit !== null
                  ? ` · ${t("profile.bookkeepingLimit", {
                      amount: money(country.bookkeepingLimit),
                      currency: country.currency ?? "",
                    })}`
                  : ""}
              </li>
            ) : null}
            {country.vatFiling ? (
              <li>
                {t("profile.filing", { period: t(`profile.filingPeriod.${country.vatFiling}`) })}
                {country.filingNote ? ` · ${country.filingNote}` : ""}
              </li>
            ) : null}
          </ul>

          <p className="text-[11px] leading-snug text-muted">
            {country.reviewedOn ? t("profile.reviewedOn", { date: country.reviewedOn }) : t("profile.notReviewed")}
          </p>
        </section>
      ) : null}

      <p className="text-[11.5px] leading-snug text-muted">{t("disclaimer")}</p>
      {err ? <p className="text-[12px] text-danger">{err}</p> : null}
    </section>
  );
}
