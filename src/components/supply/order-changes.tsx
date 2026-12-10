"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { acceptOrderChanges, proposeOrderChanges } from "@/app/actions/supply-passport";
import { canAcceptChanges, canProposeChanges, type OrderSide, type OrderStatus } from "@/lib/supply/rules";

export type ChangeLine = {
  id: string;
  productName: string;
  qty: number;
  unit: string;
  supplierQty: number | null;
  supplierNote: string | null;
};

/**
 * Предложение поставщика по позициям и срок (ТЗ WPP 15.5 п. 4, слайс EW).
 *
 * Правила берутся из того же модуля, что проверяет их на сервере (`canProposeChanges`,
 * `canAcceptChanges`): вторая копия правила в браузере разошлась бы с первой — решение BF.
 *
 * Отклонение изменений — **отмена с причиной**, которая уже есть на доске заказа; своей
 * кнопки «не принимать» не заводим (второй путь к одному факту), а строка на экране
 * говорит это словами.
 */
export function OrderChanges({
  orderId,
  side,
  manage,
  status,
  hasPortal,
  changesProposed,
  lines,
}: {
  orderId: string;
  side: OrderSide;
  manage: boolean;
  status: OrderStatus;
  hasPortal: boolean;
  changesProposed: boolean;
  lines: ChangeLine[];
}) {
  const t = useTranslations("supply");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [lineNote, setLineNote] = useState<Record<string, string>>({});
  const [eta, setEta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const canPropose = manage && canProposeChanges({ status, side, hasPortal });
  const canAccept = manage && canAcceptChanges({ status, side, changesProposed });
  const proposed = lines.filter((l) => l.supplierQty !== null);
  if (!canPropose && proposed.length === 0) return null;

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  return (
    <section className="mt-8 border border-hairline rounded-lg p-4">
      {/* У поставщика раздел называется его словами: «предложенные поставщиком» на его
          же экране читается как чужое действие (прецедент AO, поймано живым прогоном). */}
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">
        {t(side === "SUPPLIER" ? "changesHeadingSelf" : "changesHeading")}
      </h2>

      {proposed.length > 0 ? (
        <>
          <ul className="flex flex-col gap-2 mb-3">
            {proposed.map((l) => (
              <li key={l.id} className="text-sm">
                <span className="font-medium">{l.productName}</span>{" "}
                <span className="num text-muted">
                  {t("changeFromTo", { from: l.qty, to: l.supplierQty ?? 0, unit: l.unit })}
                </span>
                {l.supplierQty === 0 ? (
                  <span className="ms-2 rounded-full border border-hairline px-2 py-0.5 text-[10.5px]">
                    {t("changeDropped")}
                  </span>
                ) : null}
                {l.supplierNote ? <div className="text-[11px] text-muted">{l.supplierNote}</div> : null}
              </li>
            ))}
          </ul>
          {side === "BUYER" ? (
            canAccept ? (
              <div className="flex flex-wrap gap-2 items-center">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    start(async () => {
                      const res = await acceptOrderChanges(orderId);
                      if (res.ok) router.refresh();
                      else setError(res.reason);
                    });
                  }}
                  className="h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
                >
                  {t("acceptChanges")}
                </button>
                <p className="text-[11px] text-muted max-w-[420px]">{t("rejectChangesHint")}</p>
              </div>
            ) : (
              <p className="text-[13px] text-muted">{t("changesReadOnly")}</p>
            )
          ) : (
            <p className="text-[13px] text-muted">{t("changesWaitBuyer")}</p>
          )}
        </>
      ) : null}

      {canPropose ? (
        open ? (
          <div className="mt-4 space-y-3">
            <p className="text-[13px] text-muted">{t("proposeIntro")}</p>
            {lines.map((l) => (
              <label key={l.id} className="block space-y-1">
                <span className={label}>
                  {l.productName} · {t("proposeCurrent", { qty: l.qty, unit: l.unit })}
                </span>
                <input
                  value={qty[l.id] ?? ""}
                  onChange={(e) => setQty((prev) => ({ ...prev, [l.id]: e.target.value }))}
                  placeholder={String(l.qty)}
                  className={`${field} num`}
                />
                {/* Примечание — у строки, а не у заказа: «осталась одна партия» относится
                    к этой позиции, и одна фраза, размноженная по всем строкам, читалась
                    бы как ошибка. */}
                <input
                  value={lineNote[l.id] ?? ""}
                  onChange={(e) => setLineNote((prev) => ({ ...prev, [l.id]: e.target.value }))}
                  placeholder={t("proposeNotePlaceholder")}
                  className={field}
                />
              </label>
            ))}
            <label className="block space-y-1">
              <span className={label}>{t("confirmedEta")}</span>
              <input type="date" value={eta} onChange={(e) => setEta(e.target.value)} className={`${field} num`} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  const entries = lines
                    .map((l) => ({
                      lineId: l.id,
                      qty: (qty[l.id] ?? "").trim(),
                      note: (lineNote[l.id] ?? "").trim() || null,
                    }))
                    .filter((e) => e.qty !== "");
                  start(async () => {
                    const res = await proposeOrderChanges(orderId, { lines: entries, etaDate: eta || null });
                    if (res.ok) {
                      setOpen(false);
                      setQty({});
                      setLineNote({});
                      router.refresh();
                    } else {
                      setError(res.reason);
                    }
                  });
                }}
                className="h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
              >
                {t("proposeSubmit")}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-12 px-4 rounded-md border border-hairline text-sm"
              >
                {t("cancel")}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="h-12 px-4 rounded-md border border-hairline text-sm mt-2"
          >
            {t("proposeOpen")}
          </button>
        )
      ) : null}

      {error ? <p className="text-[13px] text-red-500 mt-2">{t(`error.${error}`)}</p> : null}
    </section>
  );
}
