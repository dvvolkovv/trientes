"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { deleteOffer, saveOffer, setOfferStatus } from "@/app/actions/offers";
import { OFFER_CURRENCIES, OFFER_UNITS } from "@/lib/products/offers-rules";
import { unitsForKind } from "@/lib/products/kinds";
import { countryTaxHint, type TaxRegime } from "@/lib/tax/vat";

export type OfferInitial = {
  price: string;
  currency: string;
  unit: string;
  cashbackPercent: string;
  /** Ставка налога, включённого в цену (слайс DR). Пусто — ставки нет. */
  taxPercent: string;
  saleRules: string;
  onlineUrl: string;
  status: "ACTIVE" | "PAUSED";
  exists: boolean;
  /** Условия абонемента (слайс DJ): пусто у любого другого типа и у безлимита. */
  passVisits: string;
  passValidDays: string;
  passAppliesToProductId: string;
};

/**
 * «Моё предложение» — цена, единица, ставка кэшбэка и правила продажи. Живёт на той же
 * странице, где правится паспорт: два экрана на одну вещь — две двери, через которые
 * данные расходятся.
 */
export function OfferForm({
  companyId,
  productId,
  initial,
  productKind = "GOODS",
  classOffers = [],
  taxRegime = "UNSPECIFIED",
  countryCode = null,
  onSaved,
}: {
  companyId: string;
  productId: string;
  initial: OfferInitial;
  /** Режим продавца (слайс DR): у неплательщика поля ставки нет вовсе. */
  taxRegime?: TaxRegime;
  /** Страна предприятия — для подсказок обычных ставок; не закон, а подсказка. */
  countryCode?: string | null;
  /** Тип позиции паспорта (слайс DG): он решает, какие единицы предлагать первыми. */
  productKind?: string;
  /** Занятия этого же предприятия: к одному из них абонемент можно сузить (ТЗ 11). */
  classOffers?: { productId: string; name: string }[];
  /**
   * Мастер создания (слайс DK) ведёт человека дальше сам, как только цена сохранена:
   * иначе на шаге стояли бы две кнопки — «сохранить» и «дальше», — и человек уходил бы
   * со шага, ничего не записав.
   */
  onSaved?: () => void;
}) {
  const t = useTranslations("offers");
  const router = useRouter();
  const [price, setPrice] = useState(initial.price);
  const [currency, setCurrency] = useState(initial.currency);
  const [unit, setUnit] = useState(initial.unit);
  const [cashback, setCashback] = useState(initial.cashbackPercent);
  const [tax, setTax] = useState(initial.taxPercent);
  const [rules, setRules] = useState(initial.saleRules);
  const [url, setUrl] = useState(initial.onlineUrl);
  const [passVisits, setPassVisits] = useState(initial.passVisits);
  const [passValidDays, setPassValidDays] = useState(initial.passValidDays);
  const [passAppliesTo, setPassAppliesTo] = useState(initial.passAppliesToProductId);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const hint = countryTaxHint(countryCode);
  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  function run(fn: () => Promise<{ ok: boolean; reason?: string }>) {
    setError(null);
    setSaved(false);
    start(async () => {
      const r = await fn();
      if (r.ok) {
        setSaved(true);
        router.refresh();
        onSaved?.();
      } else {
        setError(r.reason ?? "failed");
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <label className="block space-y-1">
          <span className={label}>{t("price")}</span>
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" className={`${field} num`} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("currency")}</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={field}>
            {OFFER_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("unit")}</span>
          {/* Единицы типа позиции — первой группой: у занятия это место, у абонемента
              посещение. Остальные остаются доступны: у живых предложений уже стоят
              единицы, выбранные до слайса DG, и отнять их значило бы запереть правку. */}
          <select value={unit} onChange={(e) => setUnit(e.target.value)} className={field}>
            <optgroup label={t("unitsForKind")}>
              {unitsForKind(productKind).map((u) => (
                <option key={u} value={u}>
                  {t(`units.${u}`)}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("unitsAll")}>
              {OFFER_UNITS.filter((u) => !unitsForKind(productKind).includes(u)).map((u) => (
                <option key={u} value={u}>
                  {t(`units.${u}`)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("cashback")}</span>
          <input
            value={cashback}
            onChange={(e) => setCashback(e.target.value)}
            inputMode="decimal"
            placeholder="—"
            className={`${field} num`}
          />
        </label>
      </div>

      {/* Ставка — обещание продавца, а не наша выплата: кошелька и эквайринга ещё нет. */}
      <p className="text-[11px] text-muted">{t("cashbackNote")}</p>

      {/* Налог (слайс DR). У неплательщика поля нет вовсе: он его не считает, и
          кнопка-обманка хуже отказа (правило BI). Режим меняется на карточке
          предприятия, и на это указано словами. */}
      {taxRegime === "VAT" ? (
        <div className="space-y-2 rounded-md border border-hairline p-3">
          <label className="block space-y-1">
            <span className={label}>{t("tax")}</span>
            <input
              value={tax}
              onChange={(e) => setTax(e.target.value)}
              inputMode="decimal"
              placeholder="—"
              className={`${field} num`}
            />
          </label>
          {hint ? (
            <div className="flex flex-wrap items-center gap-2">
              {hint.rates.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setTax(String(r))}
                  className="h-9 rounded-full border border-hairline px-3 text-[12.5px] num hover:border-accent/60"
                >
                  {r} %
                </button>
              ))}
              <span className="text-[11px] text-muted">{t("taxHint", { date: hint.checkedOn })}</span>
            </div>
          ) : null}
          <p className="text-[11px] leading-snug text-muted">{t("taxNote")}</p>
        </div>
      ) : (
        <p className="text-[11px] leading-snug text-muted">
          {taxRegime === "NOT_VAT" ? t("taxNotRegistered") : t("taxRegimeUnset")}
        </p>
      )}

      <label className="block space-y-1">
        <span className={label}>{t("onlineUrl")}</span>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className={field} />
      </label>

      {productKind === "PASS" ? (
        <div className="space-y-3 rounded-md border border-hairline p-3">
          <p className="text-[12.5px] font-semibold">{t("pass.heading")}</p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className={label}>{t("pass.visits")}</span>
              <input
                value={passVisits}
                onChange={(e) => setPassVisits(e.target.value)}
                inputMode="numeric"
                className={field}
              />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("pass.validDays")}</span>
              <input
                value={passValidDays}
                onChange={(e) => setPassValidDays(e.target.value)}
                inputMode="numeric"
                className={field}
              />
            </label>
          </div>
          {classOffers.length > 0 ? (
            <label className="block space-y-1">
              <span className={label}>{t("pass.appliesTo")}</span>
              <select value={passAppliesTo} onChange={(e) => setPassAppliesTo(e.target.value)} className={field}>
                <option value="">{t("pass.anyClass")}</option>
                {classOffers.map((o) => (
                  <option key={o.productId} value={o.productId}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {/* Пустое поле — «не ограничено», а не ноль: ноль значил бы «нет посещений». */}
          <p className="text-[11px] text-muted">{t("pass.note")}</p>
        </div>
      ) : null}

      <label className="block space-y-1">
        <span className={label}>{t("saleRules")}</span>
        <textarea value={rules} onChange={(e) => setRules(e.target.value)} rows={3} maxLength={2000} className={field} />
      </label>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            run(() =>
              saveOffer(companyId, productId, {
                price,
                currency,
                unit,
                cashbackPercent: cashback,
                taxPercent: tax,
                onlineUrl: url,
                saleRules: rules,
                passVisits,
                passValidDays,
                passAppliesToProductId: passAppliesTo,
              }),
            )
          }
          className="h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
        >
          {initial.exists ? t("save") : t("publish")}
        </button>

        {initial.exists ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                run(() => setOfferStatus(companyId, productId, initial.status === "ACTIVE" ? "PAUSED" : "ACTIVE"))
              }
              className="h-12 px-4 rounded-md border border-hairline text-sm disabled:opacity-50"
            >
              {initial.status === "ACTIVE" ? t("pause") : t("resume")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => deleteOffer(companyId, productId))}
              className="h-12 px-4 rounded-md border border-hairline text-sm text-red-500 disabled:opacity-50"
            >
              {t("remove")}
            </button>
          </>
        ) : null}
      </div>

      {initial.exists && initial.status === "PAUSED" ? <p className="text-[12px] text-muted">{t("pausedNote")}</p> : null}
      {saved ? <p className="text-[13px] text-accent">{t("saved")}</p> : null}
      {error ? <p className="text-[13px] text-red-500">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
