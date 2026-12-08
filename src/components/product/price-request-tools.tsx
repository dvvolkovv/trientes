"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  acceptPriceAsBuyer,
  acceptPriceAsSeller,
  movePriceRequestAsBuyer,
  movePriceRequestAsSeller,
  rejectPriceAsSeller,
  withdrawPriceAsBuyer,
} from "@/app/actions/retail-price";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";

/**
 * Ход и решение в розничном торге (ТЗ WPP 19.1, слайс ER).
 *
 * Один компонент на обе стороны: разница только в том, какое действие зовётся и чья
 * сторона подписана словами. Какие кнопки рисовать, решает **сервер** той же чистой
 * `retailMoves`, что проверяет действие: вторая копия правила в браузере разошлась бы с
 * первой (решение BF).
 */
const KNOWN = new Set([
  "unauth",
  "forbidden",
  "not_found",
  "not_your_move",
  "too_many_rounds",
  "move_empty",
  "below_min",
  "nothing_to_accept",
  "already_decided",
  "reason_required",
  "qty_invalid",
  "price_invalid",
  "price_not_allowed",
  "currency_invalid",
]);

export function PriceRequestTools({
  requestId,
  side,
  companyId,
  currency,
  moves,
}: {
  requestId: string;
  side: "BUYER" | "OWNER";
  /** Предприятие-продавец: его право `pricing` спрашивает действие. */
  companyId: string | null;
  currency: string;
  moves: { canMove: boolean; canAccept: boolean; canClose: boolean; mayPrice: boolean };
}) {
  const t = useTranslations("priceRequests.tools");
  const router = useRouter();
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; reason?: string }>) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) {
        setMsg(KNOWN.has(r.reason ?? "") ? t(`error.${r.reason}`) : t("error.generic"));
        return;
      }
      setPrice("");
      setNote("");
      setReason("");
      router.refresh();
    });

  if (!moves.canMove && !moves.canAccept && !moves.canClose) return null;

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-hairline p-3">
      {moves.canMove ? (
        <>
          <p className="text-[12.5px] font-semibold">{t("moveHeading")}</p>
          <div className="grid grid-cols-2 gap-2">
            {moves.mayPrice ? (
              <label className="block text-[12px] text-muted">
                {t("price", { currency })}
                <input
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  inputMode="decimal"
                  className="num mt-1 w-full rounded-md border border-hairline bg-card px-3 py-2 text-base"
                />
              </label>
            ) : null}
            <label className="block text-[12px] text-muted">
              {t("qty")}
              <input
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                inputMode="decimal"
                className="num mt-1 w-full rounded-md border border-hairline bg-card px-3 py-2 text-base"
              />
            </label>
          </div>
          <label className="block text-[12px] text-muted">
            {t("note")}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className="mt-1 w-full rounded-md border border-hairline bg-card px-3 py-2 text-base"
            />
          </label>
          <button
            type="button"
            disabled={pending}
            className={CARD_ACTION}
            onClick={() =>
              run(() =>
                side === "BUYER"
                  ? movePriceRequestAsBuyer(requestId, { qty, price, currency, note })
                  : movePriceRequestAsSeller(companyId!, requestId, { qty, price, currency, note }),
              )
            }
          >
            {t("send")}
          </button>
        </>
      ) : null}

      {moves.canAccept ? (
        <button
          type="button"
          disabled={pending}
          className={CARD_ACTION_PRIMARY}
          onClick={() =>
            run(() => (side === "BUYER" ? acceptPriceAsBuyer(requestId) : acceptPriceAsSeller(companyId!, requestId)))
          }
        >
          {t("accept")}
        </button>
      ) : null}

      {moves.canClose ? (
        <div className="space-y-2">
          <label className="block text-[12px] text-muted">
            {side === "OWNER" ? t("rejectReason") : t("withdrawReason")}
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-md border border-hairline bg-card px-3 py-2 text-base"
            />
          </label>
          <button
            type="button"
            disabled={pending}
            className={CARD_ACTION}
            onClick={() =>
              run(() =>
                side === "OWNER"
                  ? rejectPriceAsSeller(companyId!, requestId, reason)
                  : withdrawPriceAsBuyer(requestId, reason),
              )
            }
          >
            {side === "OWNER" ? t("reject") : t("withdraw")}
          </button>
        </div>
      ) : null}

      {msg ? <p className="text-[12px] text-accent">{msg}</p> : null}
    </div>
  );
}
