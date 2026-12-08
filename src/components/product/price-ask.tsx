"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { askOfferPrice } from "@/app/actions/retail-price";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";

/**
 * Коды отказа, у которых есть свои слова. Незнакомый код показывается общей фразой, а не
 * ключом: экран, печатающий `below_min`, — та же болезнь, что ключ вместо слов в DG и DJ.
 */
const KNOWN = new Set([
  "unauth",
  "offer_not_found",
  "not_negotiable",
  "note_required",
  "below_min",
  "already_open",
  "daily_limit",
  "qty_invalid",
  "price_invalid",
  "price_not_allowed",
  "currency_invalid",
]);

/**
 * «Запросить цену» и «Предложить цену» (ТЗ WPP 19.1) — одна форма: разница в том,
 * показывается ли поле цены. При «по запросу» расчёт присылает продавец, и поля цены у
 * покупателя нет вовсе — кнопка, за которой действие отвечает отказом, хуже её
 * отсутствия (правило BI).
 */
export function PriceAsk({
  offerId,
  locale,
  currency,
  mayPrice,
  fromQty,
  signedIn,
}: {
  offerId: string;
  locale: string;
  currency: string;
  /** Вправе ли покупатель называть свою цену (режимы «договорная» и «смешанный»). */
  mayPrice: boolean;
  /** Смешанный режим: торг открывается от этого количества (ТЗ 19.1). */
  fromQty: number | null;
  signedIn: boolean;
}) {
  const t = useTranslations("products.priceAsk");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState(fromQty !== null ? String(fromQty) : "1");
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!signedIn) {
    return (
      <a href={`/${locale}/login?next=${encodeURIComponent(`/${locale}/product`)}`} className={CARD_ACTION}>
        {t("signIn")}
      </a>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={CARD_ACTION}>
        {mayPrice ? t("openNegotiable") : t("openOnRequest")}
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-lg border border-hairline p-3">
      <label className="block text-[12px] text-muted">
        {t("qty")}
        <input
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          inputMode="decimal"
          className="mt-1 w-full rounded-md border border-hairline bg-card px-3 py-2 text-base"
        />
      </label>
      {mayPrice ? (
        <label className="mt-2 block text-[12px] text-muted">
          {t("price", { currency })}
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            className="mt-1 w-full rounded-md border border-hairline bg-card px-3 py-2 text-base"
          />
        </label>
      ) : null}
      <label className="mt-2 block text-[12px] text-muted">
        {t("note")}
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          className="mt-1 w-full rounded-md border border-hairline bg-card px-3 py-2 text-base"
        />
      </label>
      {msg ? <p className="mt-2 text-[12px] text-accent">{msg}</p> : null}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={pending}
          className={`${CARD_ACTION_PRIMARY} flex-1`}
          onClick={() =>
            start(async () => {
              setMsg(null);
              const r = await askOfferPrice(offerId, { qty, price: mayPrice ? price : "", currency, note });
              if (!r.ok) {
                setMsg(KNOWN.has(r.reason) ? t(`error.${r.reason}`) : t("error.generic"));
                return;
              }
              router.push(`/${locale}/cabinet/price-requests/${r.id}`);
            })
          }
        >
          {t("send")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={`${CARD_ACTION} flex-1`}>
          {t("cancel")}
        </button>
      </div>
      <p className="mt-2 text-[11px] leading-snug text-muted">{t("hint")}</p>
    </div>
  );
}
