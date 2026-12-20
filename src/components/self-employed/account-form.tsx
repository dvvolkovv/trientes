"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { saveSelfEmployed, disableSelfEmployed } from "@/app/actions/self-employed";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { REQUISITES_MAX, TAX_NUMBER_MAX } from "@/lib/self-employed/rules";
import { ADMIN_BUTTON_DANGER, ADMIN_PILL, adminChoiceLook, saveButtonClass } from "@/lib/admin-ui";

type Current = {
  currency: string;
  countryCode: string | null;
  taxNumber: string | null;
  taxRegime: string;
  taxPercent: number | null;
  requisites: string | null;
  payoutCoin: string | null;
  payoutAddress: string | null;
} | null;

/**
 * Настройка личной бухгалтерии (слайс HM, шаги 2–3 активации по ТЗ).
 *
 * KYC первым шагом ТЗ не делаем: доступа к данным проверки Taler ID нет вовсе — и на
 * экране это сказано строкой, а не умолчано (правило BN).
 *
 * Кнопка тиха, пока менять нечего (правило GM); отказ стоит у самой кнопки, а не внизу
 * раздела: на телефоне нижняя строка оказывается за краем экрана (дефекты CL, EI).
 */
export function SelfEmployedAccountForm({
  current,
  suggestedCurrency,
  suggestedCountry,
}: {
  current: Current;
  suggestedCurrency: string;
  suggestedCountry: string | null;
}) {
  const t = useTranslations("selfEmployed");
  const router = useRouter();
  const [currency, setCurrency] = useState(current?.currency ?? suggestedCurrency);
  const [countryCode, setCountryCode] = useState(current?.countryCode ?? suggestedCountry ?? "");
  const [taxNumber, setTaxNumber] = useState(current?.taxNumber ?? "");
  const [taxRegime, setTaxRegime] = useState(current?.taxRegime ?? "UNSPECIFIED");
  const [taxPercent, setTaxPercent] = useState(current?.taxPercent === null || current?.taxPercent === undefined ? "" : String(current.taxPercent));
  const [requisites, setRequisites] = useState(current?.requisites ?? "");
  const [payoutCoin, setPayoutCoin] = useState(current?.payoutCoin ?? "");
  const [payoutAddress, setPayoutAddress] = useState(current?.payoutAddress ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [pending, start] = useTransition();

  const dirty =
    !current ||
    currency !== current.currency ||
    countryCode !== (current.countryCode ?? "") ||
    taxNumber !== (current.taxNumber ?? "") ||
    taxRegime !== current.taxRegime ||
    taxPercent !== (current.taxPercent === null ? "" : String(current.taxPercent)) ||
    requisites !== (current.requisites ?? "") ||
    payoutCoin !== (current.payoutCoin ?? "") ||
    payoutAddress !== (current.payoutAddress ?? "");

  function submit() {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await saveSelfEmployed({
        currency,
        countryCode,
        taxNumber,
        taxRegime,
        taxPercent,
        requisites,
        payoutCoin,
        payoutAddress,
      });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  function turnOff() {
    setError(null);
    if (!confirmOff) {
      setConfirmOff(true);
      return;
    }
    start(async () => {
      const res = await disableSelfEmployed();
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setConfirmOff(false);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="mb-1 block text-[12px] font-semibold text-muted" htmlFor="se-currency">
          {t("form.currency")}
        </label>
        <select
          id="se-currency"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
          className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
        >
          {OFFER_CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[12px] text-muted">{t("form.currencyHint")}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[12px] font-semibold text-muted" htmlFor="se-country">
            {t("form.country")}
          </label>
          <input
            id="se-country"
            value={countryCode}
            onChange={(e) => setCountryCode(e.target.value.toUpperCase().slice(0, 2))}
            placeholder="AT"
            className="num w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[12px] font-semibold text-muted" htmlFor="se-taxnumber">
            {t("form.taxNumber")}
          </label>
          <input
            id="se-taxnumber"
            value={taxNumber}
            onChange={(e) => setTaxNumber(e.target.value.slice(0, TAX_NUMBER_MAX))}
            className="num w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
          />
        </div>
      </div>

      <div>
        <div className="mb-1 text-[12px] font-semibold text-muted">{t("form.regime")}</div>
        <div className="flex flex-wrap gap-2">
          {(["UNSPECIFIED", "NOT_VAT", "VAT"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTaxRegime(value)}
              className={`${ADMIN_PILL} ${adminChoiceLook(null, taxRegime === value).className}`}
            >
              {t(`regime.${value}`)}
            </button>
          ))}
        </div>
        {taxRegime === "VAT" ? (
          <div className="mt-3">
            <label className="mb-1 block text-[12px] font-semibold text-muted" htmlFor="se-taxpercent">
              {t("form.taxPercent")}
            </label>
            <input
              id="se-taxpercent"
              value={taxPercent}
              onChange={(e) => setTaxPercent(e.target.value)}
              inputMode="decimal"
              placeholder="20"
              className="num w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px] sm:w-40"
            />
          </div>
        ) : null}
      </div>

      <div>
        <label className="mb-1 block text-[12px] font-semibold text-muted" htmlFor="se-req">
          {t("form.requisites")}
        </label>
        <textarea
          id="se-req"
          value={requisites}
          onChange={(e) => setRequisites(e.target.value.slice(0, REQUISITES_MAX))}
          rows={3}
          className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
        />
        <p className="mt-1 text-[12px] text-muted">{t("form.requisitesHint")}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
        <div>
          <label className="mb-1 block text-[12px] font-semibold text-muted" htmlFor="se-coin">
            {t("form.payoutCoin")}
          </label>
          <input
            id="se-coin"
            value={payoutCoin}
            onChange={(e) => setPayoutCoin(e.target.value.toUpperCase().slice(0, 12))}
            placeholder="BTC"
            className="num w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-[12px] font-semibold text-muted" htmlFor="se-address">
            {t("form.payoutAddress")}
          </label>
          <input
            id="se-address"
            value={payoutAddress}
            onChange={(e) => setPayoutAddress(e.target.value.trim().slice(0, 120))}
            className="num w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
          />
        </div>
      </div>
      <p className="text-[12px] text-muted">{t("form.payoutHint")}</p>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={submit} disabled={pending || !dirty} className={saveButtonClass(dirty)}>
          {dirty ? t("form.save") : t("form.allSaved")}
        </button>
        {current ? (
          <button type="button" onClick={turnOff} disabled={pending} className={ADMIN_BUTTON_DANGER}>
            {confirmOff ? t("form.offConfirm") : t("form.off")}
          </button>
        ) : null}
      </div>
      {error ? <p className="text-[12.5px] font-semibold leading-snug text-down">{t(`error.${error}`)}</p> : null}
      {saved && !error ? <p className="text-[12.5px] leading-snug text-up">{t("form.saved")}</p> : null}
    </div>
  );
}
