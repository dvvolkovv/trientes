"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cancelClassSlotRange, previewClassSlotRange } from "@/app/actions/classes";
import { ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Исключения серии — снятие занятий за период (слайс EA).
 *
 * Диапазон — слепое действие: человек не видит, что попадёт. Поэтому сперва числа
 * («попадёт занятий: 6, записей: 3») и только потом красная кнопка; решающий счёт идёт в
 * самом действии — между предпросмотром и нажатием слот мог появиться.
 */
export function CancelClassRange({
  companyId,
  products,
}: {
  companyId: string;
  products: { id: string; name: string }[];
}) {
  const t = useTranslations("cabinetClasses");
  const router = useRouter();
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ slots: number; bookings: number; waiting: number; days: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  if (products.length === 0) return null;

  return (
    <section className="rounded-[22px] border border-hairline bg-card p-4">
      <h2 className="mb-1 text-xs uppercase tracking-[0.2em] text-muted">{t("range.heading")}</h2>
      <p className="mb-3 text-[12.5px] text-muted">{t("range.hint")}</p>

      <div className="space-y-2">
        {products.length > 1 ? (
          <label className="block space-y-1">
            <span className={label}>{t("range.product")}</span>
            <select
              className={field}
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setPreview(null);
              }}
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className={label}>{t("range.from")}</span>
            <input
              type="date"
              className={field}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <label className="block space-y-1">
            <span className={label}>{t("range.to")}</span>
            <input
              type="date"
              className={field}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPreview(null);
              }}
            />
          </label>
        </div>
        <p className="text-[11.5px] text-muted">{t("range.timezoneNote")}</p>

        {preview ? (
          <>
            <p className="text-[13px] font-semibold">
              {t("range.preview", {
                slots: preview.slots,
                bookings: preview.bookings,
                waiting: preview.waiting,
                days: preview.days,
              })}
            </p>
            <label className="block space-y-1">
              <span className={label}>{t("range.reason")}</span>
              <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <p className="text-[11.5px] text-muted">{t("range.reasonNote")}</p>
            <button
              type="button"
              className={ADMIN_BUTTON_DANGER}
              disabled={pending || preview.slots === 0}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const r = await cancelClassSlotRange({ companyId, productId, from, to, reason });
                  if (r.ok) {
                    setDone(t("range.done", { cancelled: r.cancelled, notified: r.notified }));
                    setPreview(null);
                    setReason("");
                    router.refresh();
                    return;
                  }
                  setError(r.reason);
                })
              }
            >
              {pending ? t("range.sending") : t("range.submit")}
            </button>
          </>
        ) : (
          <button
            type="button"
            className={ADMIN_BUTTON_SECONDARY}
            disabled={pending || !from || !to}
            onClick={() =>
              start(async () => {
                setError(null);
                setDone(null);
                const r = await previewClassSlotRange({ companyId, productId, from, to });
                if (r.ok) {
                  setPreview({ slots: r.slots, bookings: r.bookings, waiting: r.waiting, days: r.days });
                  return;
                }
                setError(r.reason);
              })
            }
          >
            {pending ? t("range.checking") : t("range.check")}
          </button>
        )}

        {done ? <p className="text-[12.5px] font-semibold text-up">{done}</p> : null}
        {error ? <p className="text-[12.5px] text-down">{t(`range.error.${error}`)}</p> : null}
      </div>
    </section>
  );
}
