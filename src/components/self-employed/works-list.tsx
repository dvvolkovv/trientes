"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { issueDoc, cancelDoc } from "@/app/actions/self-employed";
import { SELF_EMPLOYED_PAY_METHODS } from "@/lib/self-employed/rules";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";

export type WorkDoc = {
  id: string;
  kind: "INVOICE" | "RECEIPT";
  number: number;
  currency: string;
  total: number;
  taxPercent: number | null;
  taxTotal: number | null;
  payMethod: string | null;
  payCoin: string | null;
  payAmount: number | null;
  payRate: number | null;
  payTxHash: string | null;
  issuedAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
};

export type WorkRow = {
  orderId: string;
  number: number;
  title: string;
  customerUsername: string;
  /** Итог подписанных смет, уже записанный языком страницы: формат — дело сервера. */
  totalLabel: string | null;
  docs: WorkDoc[];
  invoiceBlocker: string | null;
  receiptBlocker: string | null;
};

/**
 * Работы и бумаги по ним (слайс HM).
 *
 * Кнопка, которой нечего сделать, **гаснет со словами** (правило BG): «смета ещё не
 * подписана», «акт ещё не подписан», «счёт уже выставлен». Исчезнувшая кнопка читается
 * как поломка, а не как правило.
 *
 * Форма чека спрашивает способ оплаты **обязательно**: чек говорит «деньги получены», а
 * «получены неизвестно как» утверждением не является; при крипте просит монету и сумму, и
 * рядом стоит строка о том, что платёж платформа не наблюдает.
 */
export function SelfEmployedWorks({ locale, rows }: { locale: string; rows: WorkRow[] }) {
  const t = useTranslations("selfEmployed");
  const router = useRouter();
  const [openOrder, setOpenOrder] = useState<string | null>(null);
  const [kind, setKind] = useState<"INVOICE" | "RECEIPT">("INVOICE");
  const [payMethod, setPayMethod] = useState("CASH");
  const [payCoin, setPayCoin] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payRate, setPayRate] = useState("");
  const [payTxHash, setPayTxHash] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [cancelFor, setCancelFor] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [pending, start] = useTransition();

  function openForm(orderId: string, next: "INVOICE" | "RECEIPT") {
    setOpenOrder(orderId);
    setKind(next);
    setError(null);
    setNote("");
    setPayMethod("CASH");
    setPayCoin("");
    setPayAmount("");
    setPayRate("");
    setPayTxHash("");
  }

  function submit(orderId: string) {
    setError(null);
    start(async () => {
      const res = await issueDoc({
        orderId,
        kind,
        note,
        payMethod: kind === "RECEIPT" ? payMethod : "",
        payCoin: kind === "RECEIPT" && payMethod === "CRYPTO" ? payCoin : "",
        payAmount: kind === "RECEIPT" && payMethod === "CRYPTO" ? payAmount : "",
        payRate: kind === "RECEIPT" && payMethod === "CRYPTO" ? payRate : "",
        payTxHash: kind === "RECEIPT" && payMethod === "CRYPTO" ? payTxHash : "",
      });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setOpenOrder(null);
      router.refresh();
    });
  }

  function cancel(docId: string) {
    setError(null);
    start(async () => {
      const res = await cancelDoc({ docId, reason: cancelReason });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setCancelFor(null);
      setCancelReason("");
      router.refresh();
    });
  }

  if (rows.length === 0) return <p className="text-[13px] text-muted">{t("works.empty")}</p>;

  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <div key={row.orderId} className="rounded-[14px] border border-hairline bg-card p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="min-w-0">
              <Link href={`/${locale}/cabinet/orders/${row.orderId}`} className="block truncate text-[14px] font-semibold hover:underline">
                <span className="num">#{row.number}</span> · {row.title}
              </Link>
              <div className="num text-[12px] text-muted">@{row.customerUsername}</div>
            </div>
            <div className="num text-[14px] font-semibold">{row.totalLabel ?? "—"}</div>
          </div>

          {row.docs.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {row.docs.map((doc) => (
                <li key={doc.id} className="text-[12.5px] leading-snug">
                  <span className="font-semibold">{t(`doc.${doc.kind}`)}</span>{" "}
                  <span className="num">
                    № {doc.number} · {doc.issuedAt}
                  </span>{" "}
                  {doc.cancelledAt ? (
                    <span className="text-down"> · {t("doc.cancelled", { reason: doc.cancelReason ?? "" })}</span>
                  ) : null}
                  {!doc.cancelledAt ? (
                    cancelFor === doc.id ? (
                      <span className="mt-1 flex flex-wrap items-center gap-2">
                        <input
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder={t("doc.cancelReason")}
                          className="w-full rounded-[10px] border border-hairline bg-background px-3 py-2 text-[16px] sm:w-64 md:text-[14px]"
                        />
                        <button type="button" onClick={() => cancel(doc.id)} disabled={pending} className={ADMIN_BUTTON_DANGER}>
                          {t("doc.cancelConfirm")}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelFor(doc.id);
                          setCancelReason("");
                        }}
                        className="ms-2 text-[12px] text-muted underline"
                      >
                        {t("doc.cancel")}
                      </button>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-2 flex flex-wrap gap-2">
            {(["INVOICE", "RECEIPT"] as const).map((k) => {
              const blocker = k === "INVOICE" ? row.invoiceBlocker : row.receiptBlocker;
              if (blocker) {
                return (
                  <span key={k} className="text-[12px] leading-snug text-muted">
                    {t(`works.blocked.${k}`)}: {t(`blocker.${blocker}`)}
                  </span>
                );
              }
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => openForm(row.orderId, k)}
                  className={k === "INVOICE" ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}
                >
                  {t(`works.issue.${k}`)}
                </button>
              );
            })}
          </div>

          {openOrder === row.orderId ? (
            <div className="mt-3 space-y-3 rounded-[12px] border border-hairline bg-background p-3">
              <div className="text-[13px] font-semibold">{t(`works.issue.${kind}`)}</div>
              {kind === "RECEIPT" ? (
                <>
                  <div className="flex flex-wrap gap-2">
                    {SELF_EMPLOYED_PAY_METHODS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPayMethod(m)}
                        className={`${ADMIN_PILL} ${adminChoiceLook(null, payMethod === m).className}`}
                      >
                        {t(`payMethod.${m}`)}
                      </button>
                    ))}
                  </div>
                  {payMethod === "CRYPTO" ? (
                    <div className="grid gap-2 sm:grid-cols-3">
                      <input
                        value={payCoin}
                        onChange={(e) => setPayCoin(e.target.value.toUpperCase().slice(0, 12))}
                        placeholder={t("works.coin")}
                        className="num w-full min-w-0 rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
                      />
                      <input
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        inputMode="decimal"
                        placeholder={t("works.coinAmount")}
                        className="num w-full min-w-0 rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
                      />
                      <input
                        value={payRate}
                        onChange={(e) => setPayRate(e.target.value)}
                        inputMode="decimal"
                        placeholder={t("works.coinRate")}
                        className="num w-full min-w-0 rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
                      />
                      <input
                        value={payTxHash}
                        onChange={(e) => setPayTxHash(e.target.value.trim())}
                        placeholder={t("works.txHash")}
                        className="num w-full min-w-0 rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] sm:col-span-3 md:text-[14px]"
                      />
                    </div>
                  ) : null}
                  <p className="text-[12px] leading-snug text-muted">{t("works.payHint")}</p>
                </>
              ) : null}
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("works.note")}
                className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
              />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => submit(row.orderId)} disabled={pending} className={ADMIN_BUTTON}>
                  {t("works.confirm")}
                </button>
                <button type="button" onClick={() => setOpenOrder(null)} disabled={pending} className={ADMIN_BUTTON_SECONDARY}>
                  {t("works.cancelForm")}
                </button>
              </div>
              {error ? <p className="text-[12.5px] font-semibold leading-snug text-down">{t(`error.${error}`)}</p> : null}
            </div>
          ) : null}
          {error && openOrder !== row.orderId ? (
            <p className="mt-2 text-[12.5px] font-semibold leading-snug text-down">{t(`error.${error}`)}</p>
          ) : null}
        </div>
      ))}
    </div>
  );
}
