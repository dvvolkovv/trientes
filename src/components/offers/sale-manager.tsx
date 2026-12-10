"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { startOfferSale, stopOfferSale } from "@/app/actions/offer-sales";
import { SALE_DISCOUNT_MAX, SALE_DISCOUNT_MIN, SALE_MAX_DAYS } from "@/lib/promos/offer-sale";
import { CASHBACK_MAX, CASHBACK_MIN } from "@/lib/products/offers-rules";
import { intlLocale } from "@/lib/locales";

export type SaleLive = {
  id: string;
  discountPercent: number | null;
  cashbackPercent: number | null;
  bulkDeal: boolean;
  urgent: boolean;
  note: string | null;
  placeName: string | null;
  endsAt: string;
};

export type SaleShelf = { id: string; name: string };

/**
 * Акция продавца по своему предложению (ТЗ WPP 25.1), слайс EU.
 *
 * Правки у живой акции нет намеренно: она меняла бы обещание под покупателем — остановить
 * и завести новую (строка остаётся историей, ТЗ 25.3). Поэтому у блока два состояния, а
 * не форма с кнопкой «сохранить».
 */
export function SaleManager({
  companyId,
  productId,
  live,
  shelves,
  limits,
  hasOffer,
  promosHref,
  locale,
}: {
  companyId: string;
  productId: string;
  live: SaleLive | null;
  shelves: SaleShelf[];
  /** Пределы производителя и своей политики — пересечение (слайс EU). */
  limits: {
    discountMax: number | null;
    cashbackAllowed: boolean;
    cashbackMin: number | null;
    cashbackMax: number | null;
  };
  hasOffer: boolean;
  promosHref: string;
  locale: string;
}) {
  const t = useTranslations("cabinetProducts.sale");
  const [discount, setDiscount] = useState("");
  const [cashback, setCashback] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [note, setNote] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [bulkDeal, setBulkDeal] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric" });

  const limitWords: string[] = [];
  if (limits.discountMax !== null) limitWords.push(t("limitDiscount", { percent: limits.discountMax }));
  if (!limits.cashbackAllowed) limitWords.push(t("limitCashbackOff"));
  else if (limits.cashbackMin !== null && limits.cashbackMax !== null) {
    limitWords.push(t("limitCashback", { min: limits.cashbackMin, max: limits.cashbackMax }));
  } else if (limits.cashbackMax !== null) {
    limitWords.push(t("limitCashbackMax", { percent: limits.cashbackMax }));
  }

  function say(reason: string, limit?: number) {
    // Каждому отказу — свои слова: «не удалось сохранить» заставило бы продавца нажимать
    // снова, хотя дело в пределе производителя (правило AS).
    switch (reason) {
      case "discount_invalid":
        return t("error.discount_invalid", { min: SALE_DISCOUNT_MIN, max: SALE_DISCOUNT_MAX });
      case "cashback_invalid":
        return t("error.cashback_invalid", { min: CASHBACK_MIN, max: CASHBACK_MAX });
      case "discount_over_limit":
        return t("error.discount_over_limit", { limit: limit ?? limits.discountMax ?? 0 });
      case "cashback_out_of_range":
        return t("error.cashback_out_of_range", { limit: limit ?? limits.cashbackMax ?? 0 });
      case "window_too_long":
        return t("error.window_too_long", { days: SALE_MAX_DAYS });
      case "promo_empty":
        return t("error.promo_empty");
      case "cashback_forbidden":
        return t("error.cashback_forbidden");
      case "window_invalid":
        return t("error.window_invalid");
      case "window_past":
        return t("error.window_past");
      case "note_has_link":
        return t("error.note_has_link");
      case "promo_active":
        return t("error.promo_active");
      case "offer_missing":
        return t("error.offer_missing");
      case "warehouse_unknown":
        return t("error.warehouse_unknown");
      case "already_stopped":
        return t("error.already_stopped");
      case "forbidden":
        return t("error.forbidden");
      default:
        return t("error.failed");
    }
  }

  if (!hasOffer) return <p className="text-sm text-muted">{t("noOffer")}</p>;

  if (live) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-semibold">{t("running", { date: day(live.endsAt) })}</p>
        <ul className="space-y-1 text-sm text-muted">
          {live.discountPercent !== null ? <li>{t("runningDiscount", { percent: live.discountPercent })}</li> : null}
          {live.cashbackPercent !== null ? <li>{t("runningCashback", { percent: live.cashbackPercent })}</li> : null}
          {live.placeName ? <li>{t("runningPlace", { place: live.placeName })}</li> : null}
          {live.urgent ? <li>{t("runningUrgent")}</li> : null}
          {live.bulkDeal ? <li>{t("runningBulk")}</li> : null}
          {live.note ? <li className="text-fg">{live.note}</li> : null}
        </ul>
        <p className="text-xs text-muted">{t("noEdit")}</p>
        <p className="text-xs text-muted">
          <a className="underline" href={promosHref}>
            {t("mailing")}
          </a>
        </p>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <button
          type="button"
          className={ADMIN_BUTTON}
          disabled={pending}
          onClick={() => {
            if (!confirmStop) {
              setConfirmStop(true);
              return;
            }
            setError(null);
            start(async () => {
              const res = await stopOfferSale(companyId, live.id);
              if (!res.ok) setError(say(res.reason));
              setConfirmStop(false);
            });
          }}
        >
          {confirmStop ? t("stopAgain") : t("stop")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t("intro")}</p>
      <p className="text-xs text-muted">
        {limitWords.length > 0 ? t("limits", { limits: limitWords.join(" · ") }) : t("limitsNone")}
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block">
          <span className={label}>{t("discount")}</span>
          <input className={field} value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" />
        </label>
        <label className="block">
          <span className={label}>{t("cashback")}</span>
          <input className={field} value={cashback} onChange={(e) => setCashback(e.target.value)} inputMode="decimal" />
        </label>
        <label className="block">
          <span className={label}>{t("endsAt")}</span>
          <input className={field} type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        </label>
        <label className="block">
          <span className={label}>{t("place")}</span>
          <select className={field} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">{t("placeAny")}</option>
            {shelves.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className={label}>{t("note")}</span>
        <input
          className={field}
          value={note}
          placeholder={t("notePlaceholder")}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
        <span>{t("urgent")}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={bulkDeal} onChange={(e) => setBulkDeal(e.target.checked)} />
        <span>{t("bulkDeal")}</span>
      </label>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending}
        onClick={() => {
          setError(null);
          start(async () => {
            const res = await startOfferSale(companyId, productId, {
              discountPercent: discount,
              cashbackPercent: cashback,
              endsAt,
              note,
              warehouseId,
              urgent,
              bulkDeal,
            });
            if (!res.ok) setError(say(res.reason, res.limit));
          });
        }}
      >
        {t("start")}
      </button>
      <p className="text-xs text-muted">{t("mailing")}</p>
    </div>
  );
}
