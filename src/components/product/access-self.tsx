"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { requestSellerAccess } from "@/app/actions/seller-access";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import type { SellerAccessState } from "@/lib/products/seller-access";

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
