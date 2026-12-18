"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { deleteCountryTerms, saveCountryTerms } from "@/app/actions/offers";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import type { TaxRegime } from "@/lib/tax/vat";
import type { CountryTaxView } from "@/lib/tax/company-tax-read";
import type { CountryTermsRow } from "@/lib/products/country-terms";
import { countryName } from "@/lib/countries";
import { useCountryName } from "@/components/common/country-names";

/**
 * Условия предложения по странам (ТЗ WPP 12.5), слайс EI.
 *
 * Правит их то же право, что цену (`pricing`): это и есть цена, только для другой
 * страны. Пустое поле означает «как у предложения», а не ноль, и это сказано строкой —
 * иначе продавец читал бы пустую ставку как «кэшбэка нет» (прецедент BD).
 *
 * Выбор страны — только из объявленных (`countries`, EG): страна, в которую продавец не
 * продаёт, была бы обманкой (правило BI). Монеты по стране тут нет вовсе: их называет
 * служба оплаты магазина (решение DW).
 */
type Draft = {
  price: string;
  currency: string;
  taxPercent: string;
  cashbackPercent: string;
  deliveryDays: string;
  deliveryNote: string;
  returnDays: string;
  returnPolicy: string;
  /** Гарантия продавца в этой стране (слайс EJ): законные сроки различаются по странам. */
  warrantyMonths: string;
  warrantyTerms: string;
};

const empty: Draft = {
  price: "",
  currency: "EUR",
  taxPercent: "",
  cashbackPercent: "",
  deliveryDays: "",
  deliveryNote: "",
  returnDays: "",
  returnPolicy: "",
  warrantyMonths: "",
  warrantyTerms: "",
};

function draftOf(row: CountryTermsRow, fallbackCurrency: string): Draft {
  return {
    price: row.price === null ? "" : String(row.price),
    currency: row.currency ?? fallbackCurrency,
    taxPercent: row.taxPercent === null ? "" : String(row.taxPercent),
    cashbackPercent: row.cashbackPercent === null ? "" : String(row.cashbackPercent),
    deliveryDays: row.deliveryDays === null ? "" : String(row.deliveryDays),
    deliveryNote: row.deliveryNote ?? "",
    returnDays: row.returnDays === null ? "" : String(row.returnDays),
    returnPolicy: row.returnPolicy ?? "",
    warrantyMonths: row.warrantyMonths === null ? "" : String(row.warrantyMonths),
    warrantyTerms: row.warrantyTerms ?? "",
  };
}

export function CountryTermsManager({
  companyId,
  productId,
  countries,
  rows,
  baseCurrency,
  taxRegime = "UNSPECIFIED",
  rateHints = {},
}: {
  companyId: string;
  productId: string;
  /** Объявленные страны предложения (EG). Пусто — показываем, что сперва нужны страны. */
  countries: string[];
  rows: CountryTermsRow[];
  baseCurrency: string;
  /** Режим продавца (DR): у неплательщика поля ставки налога нет вовсе (правило BI). */
  taxRegime?: TaxRegime;
  /** Подсказки ставок по странам: считает сервер одним запросом (слайс HA). */
  rateHints?: Record<string, NonNullable<CountryTaxView["rateHint"]>>;
}) {
  const t = useTranslations("cabinetProducts.countryTerms");
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(empty);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  const byCountry = new Map(rows.map((r) => [r.country, r]));
  const free = countries.filter((c) => !byCountry.has(c));
  /**
   * Страны, которых продавец больше не объявил, но условия для них остались (он убрал
   * страну из продаж уже после). Такая строка не действует ни на витрине, ни в кассе, и
   * невидимой её держать нельзя — иначе убрать её нечем. Правка там запрещена (действие
   * вернёт `country_not_offered`), поэтому кнопка там одна: снять (правило BI).
   */
  const orphan = rows.map((r) => r.country).filter((c) => !countries.includes(c));
  const shown = [...countries, ...orphan];
  // Название на языке экрана: кнопки покупателя говорят «Германия», и кабинет обязан
  // звать ту же страну тем же словом (болезнь «одна вещь двумя именами», BQ).
  const regionName = useCountryName();
  const name = (code: string) => {
    try {
      return regionName(code) || countryName(code) || code;
    } catch {
      return countryName(code) ?? code;
    }
  };

  function edit(code: string) {
    const row = byCountry.get(code);
    setOpen(code);
    setDraft(row ? draftOf(row, baseCurrency) : { ...empty, currency: baseCurrency });
    setError(null);
    setDone(null);
    setConfirm(null);
  }

  function save(code: string) {
    setError(null);
    setDone(null);
    start(async () => {
      const res = await saveCountryTerms(companyId, productId, { country: code, ...draft });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setDone(code);
      setOpen(null);
      router.refresh();
    });
  }

  function remove(code: string) {
    if (confirm !== code) {
      setConfirm(code);
      return;
    }
    setError(null);
    start(async () => {
      const res = await deleteCountryTerms(companyId, productId, code);
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setConfirm(null);
      setOpen(null);
      router.refresh();
    });
  }

  // Подсказки по странам приходят с сервера одним запросом (слайс HA): профиль страны
  // старше реестра в коде, а запрос на страну в цикле был бы дефектом AD.
  const hint = (open && rateHints[open]) || null;

  return (
    <div className="mt-4 pt-4 border-t border-hairline space-y-3">
      <h3 className="text-xs uppercase tracking-[0.2em] text-muted">{t("heading")}</h3>
      <p className="text-[11.5px] leading-snug text-muted">{t("note")}</p>

      {countries.length === 0 ? (
        <p className="text-[12.5px] text-muted">{t("noCountries")}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {shown.map((code) => {
              const row = byCountry.get(code);
              const dropped = orphan.includes(code);
              return (
                <li key={code} className="rounded-md border border-hairline p-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium">{name(code)}</span>
                      {dropped ? (
                        <span className="block text-[11.5px] text-muted">{t("dropped")}</span>
                      ) : null}
                      <span className="block text-[11.5px] text-muted">
                        {row
                          ? [
                              row.price !== null && row.currency ? `${row.price} ${row.currency}` : null,
                              row.taxPercent !== null ? t("summaryTax", { percent: row.taxPercent }) : null,
                              row.cashbackPercent !== null ? t("summaryCashback", { percent: row.cashbackPercent }) : null,
                              row.deliveryDays !== null ? t("summaryDelivery", { days: row.deliveryDays }) : null,
                              row.returnDays !== null ? t("summaryReturn", { days: row.returnDays }) : null,
                              row.warrantyMonths !== null ? t("summaryWarranty", { months: row.warrantyMonths }) : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : t("sameAsOffer")}
                      </span>
                    </div>
                    {dropped ? (
                      <button
                        type="button"
                        onClick={() => remove(code)}
                        disabled={pending}
                        className="h-11 shrink-0 rounded-md border border-hairline px-3 text-[12.5px] hover:border-accent disabled:opacity-60"
                      >
                        {confirm === code ? t("clearConfirm") : t("clear")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => (open === code ? setOpen(null) : edit(code))}
                        className="h-11 shrink-0 rounded-md border border-hairline px-3 text-[12.5px] hover:border-accent"
                      >
                        {open === code ? t("close") : row ? t("edit") : t("add")}
                      </button>
                    )}
                  </div>

                  {open === code && !dropped ? (
                    <div className="mt-3 space-y-3 border-t border-hairline pt-3">
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className={label}>{t("price")}</span>
                          <input
                            value={draft.price}
                            onChange={(e) => setDraft({ ...draft, price: e.target.value })}
                            inputMode="decimal"
                            placeholder="—"
                            className={`${field} num`}
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className={label}>{t("currency")}</span>
                          <select
                            value={draft.currency}
                            onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
                            className={field}
                          >
                            {OFFER_CURRENCIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      {/* У неплательщика НДС поля ставки нет вовсе, а не погашено:
                          обманка хуже отказа (правило BI, дословно решение DR). */}
                      {taxRegime === "VAT" ? (
                        <label className="block space-y-1">
                          <span className={label}>{t("tax")}</span>
                          <input
                            value={draft.taxPercent}
                            onChange={(e) => setDraft({ ...draft, taxPercent: e.target.value })}
                            inputMode="decimal"
                            placeholder="—"
                            className={`${field} num`}
                          />
                          {hint ? (
                            <span className="block text-[11px] text-muted">
                              {hint.checkedOn
                                ? t("taxHint", { rates: hint.rates.join(" · "), date: hint.checkedOn })
                                : t("taxHintNoDate", { rates: hint.rates.join(" · ") })}
                            </span>
                          ) : null}
                        </label>
                      ) : null}

                      <label className="block space-y-1">
                        <span className={label}>{t("cashback")}</span>
                        <input
                          value={draft.cashbackPercent}
                          onChange={(e) => setDraft({ ...draft, cashbackPercent: e.target.value })}
                          inputMode="decimal"
                          placeholder="—"
                          className={`${field} num`}
                        />
                      </label>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className={label}>{t("deliveryDays")}</span>
                          <input
                            value={draft.deliveryDays}
                            onChange={(e) => setDraft({ ...draft, deliveryDays: e.target.value })}
                            inputMode="numeric"
                            placeholder="—"
                            className={`${field} num`}
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className={label}>{t("returnDays")}</span>
                          <input
                            value={draft.returnDays}
                            onChange={(e) => setDraft({ ...draft, returnDays: e.target.value })}
                            inputMode="numeric"
                            placeholder="—"
                            className={`${field} num`}
                          />
                        </label>
                        {/* Гарантия по стране (ТЗ WPP 12.6, слайс EJ): законные сроки
                            различаются (ЕС два года, Великобритания шесть лет), и одно
                            число на все страны было бы обещанием, неверным в одной. */}
                        <label className="block space-y-1">
                          <span className={label}>{t("warrantyMonths")}</span>
                          <input
                            value={draft.warrantyMonths}
                            onChange={(e) => setDraft({ ...draft, warrantyMonths: e.target.value })}
                            inputMode="numeric"
                            placeholder="—"
                            className={`${field} num`}
                          />
                        </label>
                      </div>

                      <label className="block space-y-1">
                        <span className={label}>{t("deliveryNote")}</span>
                        <textarea
                          value={draft.deliveryNote}
                          onChange={(e) => setDraft({ ...draft, deliveryNote: e.target.value })}
                          rows={2}
                          className={field}
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className={label}>{t("returnPolicy")}</span>
                        <textarea
                          value={draft.returnPolicy}
                          onChange={(e) => setDraft({ ...draft, returnPolicy: e.target.value })}
                          rows={2}
                          className={field}
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className={label}>{t("warrantyTerms")}</span>
                        <textarea
                          value={draft.warrantyTerms}
                          onChange={(e) => setDraft({ ...draft, warrantyTerms: e.target.value })}
                          rows={2}
                          className={field}
                        />
                      </label>

                      <p className="text-[11px] leading-snug text-muted">{t("deliveryNoteHint")}</p>

                      {/* Отказ стоит у той кнопки, которую нажали: внизу раздела он на
                          телефоне оказывается за краем экрана, и человек читает «ничего
                          не произошло» (тот же дефект живой прогон нашёл в CL). */}
                      {error ? <p className="text-[12.5px] text-red-500">{t(`error.${error}`)}</p> : null}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => save(code)}
                          disabled={pending}
                          className="h-12 rounded-md bg-accent px-4 text-[13px] font-semibold text-background disabled:opacity-60"
                        >
                          {t("save")}
                        </button>
                        {byCountry.has(code) ? (
                          <button
                            type="button"
                            onClick={() => remove(code)}
                            disabled={pending}
                            className="h-12 rounded-md border border-hairline px-4 text-[13px] hover:border-accent disabled:opacity-60"
                          >
                            {confirm === code ? t("clearConfirm") : t("clear")}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {free.length === 0 && rows.length > 0 ? (
            <p className="text-[11.5px] text-muted">{t("allCovered")}</p>
          ) : null}
        </>
      )}

      {/* Сохранённое закрывает карточку, поэтому подтверждение остаётся внизу раздела —
          оно относится к списку, а не к полю. Отказ, наоборот, стоит у кнопки. */}
      {error && open === null ? <p className="text-[12.5px] text-red-500">{t(`error.${error}`)}</p> : null}
      {done ? <p className="text-[12.5px] text-accent">{t("saved", { country: name(done) })}</p> : null}
    </div>
  );
}
