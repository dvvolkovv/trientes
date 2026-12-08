"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { acceptPrice, askSpecialPrice, closePrice, movePriceRequest } from "@/app/actions/wholesale";
import { resolveWholesale, type WholesaleRow } from "@/lib/products/wholesale";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { PriceRequestCard, type RequestCard } from "@/components/product/price-request-card";

const field = "w-full rounded-lg border border-line bg-card px-3 py-2 text-base";
const label = "block text-[12.5px] text-muted mb-1";

export type SelfRow = WholesaleRow & { note: string | null };

/**
 * Оптовая цена глазами продавца (слайс EQ, ТЗ WPP 18, пункт 4: «видит, какая цена и
 * почему применена»).
 *
 * Цена считается **тем же** модулем, что на сервере (`resolveWholesale`): вторая копия
 * правила разошлась бы с первой (решение BF). Поэтому количество и страну продавец меняет
 * на месте — ступень «от 100 шт.» без количества ответа не имеет.
 */
export function WholesaleSelf({
  companyId,
  productId,
  rows,
  isDealer,
  countries,
  rrp,
  requests,
  canAsk,
}: {
  companyId: string;
  productId: string;
  rows: SelfRow[];
  isDealer: boolean;
  countries: string[];
  rrp: { price: number; currency: string } | null;
  requests: RequestCard[];
  canAsk: boolean;
}) {
  const t = useTranslations("cabinetProducts.wholesale");
  const locale = useLocale();
  // Имя страны — на языке страницы: английское «Switzerland» рядом с русским текстом это
  // одна вещь двумя словами (болезнь BQ, поймана живым прогоном EI).
  const regions = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);
  const land = (code: string | null) => (code ? regions?.of(code) ?? code : null);
  // Единицы — тот же словарь, что у предложения и у «где взять»: своей копии не заводим
  // (болезнь списка локалей из уборки AU).
  const tu = useTranslations("offers.units");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [qty, setQty] = useState("1");
  const [country, setCountry] = useState(countries[0] ?? "");
  const [asking, setAsking] = useState(false);
  const [askQty, setAskQty] = useState("");
  const [askPrice, setAskPrice] = useState("");
  const [askCurrency, setAskCurrency] = useState("EUR");
  const [askUntil, setAskUntil] = useState("");
  const [askNote, setAskNote] = useState("");

  const qtyNum = Number(qty.replace(",", ".")) || 0;
  const resolved = useMemo(
    () =>
      resolveWholesale(rows, {
        buyerCompanyId: companyId,
        isDealer,
        country: country || null,
        qty: qtyNum,
        at: new Date(),
      }),
    [rows, companyId, isDealer, country, qtyNum],
  );

  function run(fn: () => Promise<{ ok: boolean; reason?: string }>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r?.ok) {
        after?.();
        router.refresh();
      } else setError(r?.reason ?? "forbidden");
    });
  }

  const openRequest = requests.find((r) => r.status === "OPEN");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className={label}>{t("selfQty")}</span>
          <input value={qty} onChange={(e) => setQty(e.target.value)} className={`${field} num`} inputMode="decimal" />
        </label>
        <label className="block">
          <span className={label}>{t("selfCountry")}</span>
          <select value={country} onChange={(e) => setCountry(e.target.value)} className={field}>
            <option value="">{t("selfCountryAny")}</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>

      {resolved ? (
        <div className="rounded-xl border border-line p-3 space-y-1">
          <div className="text-[15px] font-semibold">
            {t("selfPrice", { price: resolved.price, currency: resolved.currency, unit: tu(resolved.unit) })}
          </div>
          <ol className="space-y-0.5">
            {resolved.steps.map((s) => (
              <li key={s.rowId} className="text-[12.5px] text-muted leading-tight break-words">
                {s.kind === "price"
                  ? t("chainPrice", {
                      price: s.price,
                      currency: s.currency,
                      level: [t(`scope.${s.scope}.label`), land(s.country), s.minQty > 0 ? t("fromQty", { qty: s.minQty }) : null]
                        .filter(Boolean)
                        .join(" · "),
                    })
                  : t("chainDiscount", {
                      percent: s.percent,
                      result: s.result,
                      level: [t(`scope.${s.scope}.label`), land(s.country), s.minQty > 0 ? t("fromQty", { qty: s.minQty }) : null]
                        .filter(Boolean)
                        .join(" · "),
                    })}
              </li>
            ))}
          </ol>
          <p className="text-[12.5px] text-muted leading-relaxed">{t("selfPaymentNote")}</p>
        </div>
      ) : (
        <p className="text-[13px] text-muted">{rows.length === 0 ? t("selfNoRows") : t("selfNoPrice")}</p>
      )}

      {resolved && resolved.unusable.length > 0 ? (
        <p className="text-[12.5px] text-muted">{t("selfUnusable", { count: resolved.unusable.length })}</p>
      ) : null}

      {rrp ? (
        <div className="rounded-xl border border-line p-3 space-y-1">
          <div className="text-[13px] font-semibold">{t("selfRrp", { price: rrp.price, currency: rrp.currency })}</div>
          <p className="text-[12.5px] text-muted leading-relaxed">{t("selfRrpHint")}</p>
        </div>
      ) : null}

      {rows.length > 0 ? (
        <details className="rounded-xl border border-line p-3">
          <summary className="text-[13px] font-semibold cursor-pointer">{t("selfLevels")}</summary>
          <ul className="space-y-1 pt-2">
            {rows.map((row) => (
              <li key={row.id} className="text-[12.5px] text-muted leading-tight break-words">
                {[
                  row.price !== null
                    ? t("rowPrice", { price: row.price, currency: row.currency ?? "", unit: tu(row.unit) })
                    : t("rowDiscount", { percent: row.discountPercent ?? 0 }),
                  t(`scope.${row.scope}.label`),
                  land(row.country),
                  row.minQty > 0 ? t("fromQty", { qty: row.minQty }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="space-y-2">
        <div className="text-[13px] font-semibold">{t("selfRequests")}</div>
        {requests.length === 0 ? <p className="text-[12.5px] text-muted">{t("selfRequestsEmpty")}</p> : null}
        {requests.map((r) => (
          <PriceRequestCard
            key={r.id}
            request={r}
            side="BUYER"
            companyId={companyId}
            onMove={movePriceRequest}
            onAccept={acceptPrice}
            onClose={closePrice}
          />
        ))}

        {!canAsk ? (
          <p className="text-[12.5px] text-muted">{t("askNoRight")}</p>
        ) : openRequest ? (
          <p className="text-[12.5px] text-muted">{t("askAlreadyOpen")}</p>
        ) : asking ? (
          <div className="rounded-xl border border-line p-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className={label}>{t("askQtyField")}</span>
                <input value={askQty} onChange={(e) => setAskQty(e.target.value)} className={`${field} num`} inputMode="decimal" />
              </label>
              <label className="block">
                <span className={label}>{t("askUntilField")}</span>
                <input type="date" value={askUntil} onChange={(e) => setAskUntil(e.target.value)} className={field} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className={label}>{t("askPriceField")}</span>
                <input value={askPrice} onChange={(e) => setAskPrice(e.target.value)} className={`${field} num`} inputMode="decimal" />
              </label>
              <label className="block">
                <span className={label}>{t("currency")}</span>
                <select value={askCurrency} onChange={(e) => setAskCurrency(e.target.value)} className={field}>
                  {OFFER_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block">
              <span className={label}>{t("askNoteField")}</span>
              <textarea value={askNote} onChange={(e) => setAskNote(e.target.value)} rows={3} className={field} />
            </label>
            {error ? <p className="text-[12.5px] text-rose-400">{t(`error.${error}`)}</p> : null}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  run(
                    () =>
                      askSpecialPrice(companyId, productId, {
                        qty: askQty,
                        countries: country ? [country] : [],
                        validTo: askUntil || null,
                        price: askPrice,
                        currency: askCurrency,
                        note: askNote,
                      }),
                    () => {
                      setAsking(false);
                      setAskNote("");
                    },
                  )
                }
                className={ADMIN_BUTTON}
              >
                {t("askSend")}
              </button>
              <button type="button" disabled={pending} onClick={() => setAsking(false)} className={ADMIN_BUTTON_SECONDARY}>
                {t("cancel")}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={pending} onClick={() => setAsking(true)} className={ADMIN_BUTTON_SECONDARY}>
            {t("askOpen")}
          </button>
        )}
      </div>

      {error && !asking ? <p className="text-[12.5px] text-rose-400">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
