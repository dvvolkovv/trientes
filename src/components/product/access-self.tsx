"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { requestSellerAccess } from "@/app/actions/seller-access";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import type { SellerAccessState } from "@/lib/products/seller-access";
import { CountryPicker } from "@/components/common/country-picker";
import { SELL_CHANNELS } from "@/lib/export-control/rules";

/**
 * Свой доступ к чужому паспорту глазами продавца (слайс EF, ТЗ WPP 9.2).
 *
 * У каждого состояния свои слова: «нужно разрешение», «заявка у производителя»,
 * «одобрено с условиями», «отказано с причиной», «разрешение отозвано». Погасшая кнопка
 * без объяснения была дефектом BG, и здесь объяснение стоит всегда — даже там, где
 * просить нельзя вовсе (режим «только авторизованные»).
 */
export function AccessSelfBlock({
  companyId,
  productId,
  state,
  conditions,
  decisionReason,
  revokeReason,
  priceHint,
  currencyHint,
  unitHint,
  cashbackHint,
  countryCode = null,
  requiresEndUse = false,
  bannedCountries = [],
  reviewCountries = [],
}: {
  companyId: string;
  productId: string;
  state: SellerAccessState;
  conditions: string | null;
  decisionReason: string | null;
  revokeReason: string | null;
  priceHint?: string;
  currencyHint?: string;
  unitHint?: string;
  cashbackHint?: string;
  /** Страна предприятия — умолчание стран продаж (слайс EG). */
  countryCode?: string | null;
  /** Производитель требует заявление о конечном использовании (ТЗ 9.3). */
  requiresEndUse?: boolean;
  /** Страны, которые он запретил вовсе: их в выборе нет (правило BI). */
  bannedCountries?: string[];
  reviewCountries?: string[];
}) {
  const t = useTranslations("cabinetProducts.access");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(priceHint ?? "");
  const [currency, setCurrency] = useState(currencyHint ?? "EUR");
  const [unit, setUnit] = useState(unitHint ?? "pcs");
  const [cashback, setCashback] = useState(cashbackHint ?? "");
  const [note, setNote] = useState("");
  const [countries, setCountries] = useState<string[]>(countryCode ? [countryCode] : []);
  const [channels, setChannels] = useState<string[]>(["OFFLINE"]);
  const [endUse, setEndUse] = useState("");

  const canAsk = state === "request" || state === "rejected" || state === "revoked";

  function send() {
    setError(null);
    startTransition(async () => {
      const r = await requestSellerAccess({
        companyId,
        productId,
        price,
        currency,
        unit,
        cashbackPercent: cashback,
        note,
        countries,
        channels,
        endUseNote: endUse,
      });
      if (r.ok) {
        setOpen(false);
        router.refresh();
      } else setError(r.reason);
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-[12.5px] font-semibold">{t(`self.${state}.title`)}</p>
      <p className="text-[12.5px] text-muted">{t(`self.${state}.hint`)}</p>
      {state === "allow" && conditions ? (
        <p className="text-[12.5px] text-muted">{t("self.conditions", { conditions })}</p>
      ) : null}
      {state === "rejected" && decisionReason ? (
        <p className="text-[12.5px] text-muted">{t("self.reason", { reason: decisionReason })}</p>
      ) : null}
      {state === "revoked" && revokeReason ? (
        <p className="text-[12.5px] text-muted">{t("self.reason", { reason: revokeReason })}</p>
      ) : null}

      {canAsk ? (
        open ? (
          <div className="space-y-2">
            <p className="text-[12.5px] text-muted">{t("self.formHint")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[12.5px] font-semibold">{t("self.price")}</span>
                <input
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  inputMode="decimal"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[12.5px] font-semibold">{t("self.currency")}</span>
                <input
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[12.5px] font-semibold">{t("self.unit")}</span>
                <input
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[12.5px] font-semibold">{t("self.cashback")}</span>
                <input
                  value={cashback}
                  onChange={(e) => setCashback(e.target.value)}
                  inputMode="decimal"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
            </div>
            {/* Страны и каналы (слайс EG, ТЗ 9.3): разрешение выдаётся по каждой стране
                отдельно, поэтому просить нужно страны, а не «регион» словами. */}
            <CountryPicker
              value={countries}
              onChange={setCountries}
              label={t("self.countries")}
              hint={bannedCountries.length ? t("self.countriesBanned", { list: bannedCountries.join(", ") }) : t("self.countriesHint")}
              searchPlaceholder={t("countries.search")}
              hideEmbargoed
            />
            {reviewCountries.length ? (
              <p className="text-[12.5px] text-muted">{t("self.countriesReview", { list: reviewCountries.join(", ") })}</p>
            ) : null}
            <div className="space-y-2">
              <span className="text-[12.5px] font-semibold">{t("self.channels")}</span>
              <div className="flex flex-wrap gap-1.5">
                {SELL_CHANNELS.map((c) => {
                  const on = channels.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setChannels(on ? channels.filter((x) => x !== c) : [...channels, c])}
                      className={`min-h-11 rounded-lg border px-3 py-2 text-[12.5px] ${
                        on ? "border-accent bg-accent/10 font-semibold" : "border-border"
                      }`}
                    >
                      {t(`channel.${c}`)}
                    </button>
                  );
                })}
              </div>
            </div>
            {requiresEndUse ? (
              <label className="block space-y-1">
                <span className="text-[12.5px] font-semibold">{t("self.endUse")}</span>
                <textarea
                  value={endUse}
                  onChange={(e) => setEndUse(e.target.value)}
                  rows={3}
                  placeholder={t("self.endUsePlaceholder")}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
                <span className="block text-[12.5px] text-muted leading-tight">{t("self.endUseHint")}</span>
              </label>
            ) : null}
            <label className="block space-y-1">
              <span className="text-[12.5px] font-semibold">{t("self.note")}</span>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <button type="button" disabled={pending} onClick={send} className={ADMIN_BUTTON}>
              {t("self.send")}
            </button>
          </div>
        ) : (
          <button type="button" disabled={pending} onClick={() => setOpen(true)} className={ADMIN_BUTTON}>
            {state === "request" ? t("self.ask") : t("self.askAgain")}
          </button>
        )
      ) : null}

      {error ? <p className="text-[12.5px] font-semibold text-red-500">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
