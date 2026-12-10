"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { canAccept, canMove } from "@/lib/products/wholesale";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { intlLocale } from "@/lib/locales";

export type RequestRoundCard = {
  id: string;
  side: "BUYER" | "OWNER";
  price: number | null;
  currency: string | null;
  qty: number | null;
  validTo: string | null;
  note: string | null;
  authorName: string | null;
  at: string;
};

export type RequestCard = {
  id: string;
  productName: string;
  buyerName: string;
  qty: number | null;
  countries: string[];
  validTo: string | null;
  status: "OPEN" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";
  lastSide: "BUYER" | "OWNER";
  decisionReason: string | null;
  rounds: RequestRoundCard[];
  hasResult: boolean;
};

const field = "w-full rounded-lg border border-line bg-card px-3 py-2 text-base";
const label = "block text-[12.5px] text-muted mb-1";

/**
 * Один торг об особой цене — глазами любой из двух сторон (слайс EQ, ТЗ WPP 18, шаги 1–3).
 *
 * Правила хода одни и те же на сервере и в браузере (`canMove`, `canAccept`): вторая копия
 * правила разошлась бы с первой (решение BF). Нечего нажать — пишем словами, **почему**
 * (урок живых прогонов BF и BG: погасшая кнопка без объяснения читается как поломка).
 */
export function PriceRequestCard({
  request,
  side,
  companyId,
  onMove,
  onAccept,
  onClose,
}: {
  request: RequestCard;
  side: "BUYER" | "OWNER";
  companyId: string;
  onMove: (companyId: string, requestId: string, move: {
    qty: string;
    countries: string[];
    validTo: string | null;
    price: string;
    currency: string;
    note: string;
  }) => Promise<{ ok: boolean; reason?: string }>;
  onAccept: (companyId: string, requestId: string) => Promise<{ ok: boolean; reason?: string }>;
  onClose: (
    companyId: string,
    requestId: string,
    outcome: "REJECTED" | "WITHDRAWN",
    reason: string,
  ) => Promise<{ ok: boolean; reason?: string }>;
}) {
  const t = useTranslations("cabinetProducts.wholesale");
  const locale = useLocale();
  const router = useRouter();
  // Дата — в формате языка страницы, а не браузера (находка DD).
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(intlLocale(locale)) : "");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [qty, setQty] = useState(request.qty ? String(request.qty) : "");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");

  const last = request.rounds.length > 0 ? request.rounds[request.rounds.length - 1] : null;
  const myMove = canMove({ status: request.status, lastSide: request.lastSide }, side);
  const acceptable = canAccept(
    { status: request.status, lastSide: request.lastSide },
    side,
    last ? { side: last.side, price: last.price, currency: last.currency } : null,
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

  return (
    <div className="rounded-xl border border-line p-3 space-y-2">
      <div className="text-[13px] font-semibold break-words">
        {side === "OWNER" ? request.buyerName : request.productName}
      </div>
      <div className="text-[12.5px] text-muted leading-tight break-words">
        {[
          t(`status.${request.status}`),
          request.qty ? t("askQty", { qty: request.qty }) : null,
          request.countries.length > 0 ? request.countries.join(", ") : null,
          request.validTo ? t("askUntil", { date: fmt(request.validTo) }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>

      <ol className="space-y-1">
        {request.rounds.map((r) => (
          <li key={r.id} className="rounded-lg border border-line/60 px-2 py-1.5">
            <div className="text-[12.5px] font-semibold">
              {t(`side.${r.side}`)}
              {r.authorName ? ` · ${r.authorName}` : ""} · {fmt(r.at)}
            </div>
            {r.price !== null ? (
              <div className="text-[13px]">
                {t("roundPrice", { price: r.price, currency: r.currency ?? "" })}
                {r.qty ? ` · ${t("askQty", { qty: r.qty })}` : ""}
                {r.validTo ? ` · ${t("askUntil", { date: fmt(r.validTo) })}` : ""}
              </div>
            ) : null}
            {r.note ? <div className="text-[12.5px] text-muted break-words">{r.note}</div> : null}
          </li>
        ))}
      </ol>

      {request.status === "ACCEPTED" ? <p className="text-[12.5px] text-muted">{t("acceptedNote")}</p> : null}
      {request.decisionReason ? (
        <p className="text-[12.5px] text-muted break-words">{t("closedReason", { reason: request.decisionReason })}</p>
      ) : null}

      {request.status === "OPEN" && !myMove ? <p className="text-[12.5px] text-muted">{t("waitingOther")}</p> : null}

      {myMove ? (
        <div className="space-y-2">
          {acceptable ? (
            <button type="button" disabled={pending} onClick={() => run(() => onAccept(companyId, request.id))} className={ADMIN_BUTTON}>
              {t("accept", { price: last!.price ?? 0, currency: last!.currency ?? "" })}
            </button>
          ) : null}

          {moving ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className={label}>{t("offerPrice")}</span>
                  <input value={price} onChange={(e) => setPrice(e.target.value)} className={`${field} num`} inputMode="decimal" />
                </label>
                <label className="block">
                  <span className={label}>{t("currency")}</span>
                  <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={field}>
                    {OFFER_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block">
                <span className={label}>{t("offerQty")}</span>
                <input value={qty} onChange={(e) => setQty(e.target.value)} className={`${field} num`} inputMode="decimal" />
              </label>
              <label className="block">
                <span className={label}>{t("offerNote")}</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className={field} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () =>
                        onMove(companyId, request.id, {
                          qty,
                          countries: request.countries,
                          validTo: request.validTo,
                          price,
                          currency,
                          note,
                        }),
                      () => {
                        setMoving(false);
                        setPrice("");
                        setNote("");
                      },
                    )
                  }
                  className={ADMIN_BUTTON}
                >
                  {t("sendOffer")}
                </button>
                <button type="button" disabled={pending} onClick={() => setMoving(false)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("cancel")}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={pending} onClick={() => setMoving(true)} className={ADMIN_BUTTON_SECONDARY}>
              {t("counter")}
            </button>
          )}

          {closing ? (
            <div className="space-y-2">
              <label className="block">
                <span className={label}>{side === "OWNER" ? t("rejectReason") : t("withdrawNote")}</span>
                <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => onClose(companyId, request.id, side === "OWNER" ? "REJECTED" : "WITHDRAWN", reason),
                      () => setClosing(false),
                    )
                  }
                  className={ADMIN_BUTTON_DANGER}
                >
                  {side === "OWNER" ? t("reject") : t("withdraw")}
                </button>
                <button type="button" disabled={pending} onClick={() => setClosing(false)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("cancel")}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={pending} onClick={() => setClosing(true)} className={ADMIN_BUTTON_SECONDARY}>
              {side === "OWNER" ? t("reject") : t("withdraw")}
            </button>
          )}
        </div>
      ) : null}

      {error ? <p className="text-[12.5px] text-rose-400">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
