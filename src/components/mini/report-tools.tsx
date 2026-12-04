"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { reportMini, restoreMini, suspendMini } from "@/app/actions/mini";

/**
 * Жалоба на объявление и надзор модератора (слайс DN, § 2.6 спеки).
 *
 * Жалоба **ничего не гасит**: она зовёт сотрудника платформы. Снимает объявление
 * модератор очереди `products` своей кнопкой — жалуется заинтересованная сторона, и
 * снятие по её слову было бы цензурой (дословно разборы AQ и DM).
 */
export function MiniReportTools({
  miniId,
  signedIn,
  canModerate,
  suspended,
}: {
  miniId: string;
  signedIn: boolean;
  canModerate: boolean;
  suspended: boolean;
}) {
  const t = useTranslations("mini.report");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  // Причина снятия — своё поле и свои слова: у жалобщика и у модератора разные дела,
  // и общая переменная переносила бы текст жалобы в причину снятия, а отказ печатался
  // чужой фразой («кратко опишите, что не так» вместо «укажите причину снятия»).
  // Та же болезнь подписи-лжи, что BI нашёл у кнопки возврата заказа.
  const [staffReason, setStaffReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function send() {
    setErr(null);
    start(async () => {
      const res = await reportMini(miniId, reason);
      if (!res.ok) {
        setErr(t(`err.${res.reason}`));
        return;
      }
      setOpen(false);
      setMsg(t("sent"));
    });
  }

  function moderate(suspend: boolean) {
    setErr(null);
    start(async () => {
      const res = suspend ? await suspendMini(miniId, staffReason) : await restoreMini(miniId);
      if (!res.ok) {
        setErr(t(`staffErr.${res.reason}`));
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      {msg && <p className="text-[12.5px] font-semibold text-up">{msg}</p>}
      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}

      {signedIn && !open && !msg && (
        <button type="button" onClick={() => setOpen(true)} className={CARD_ACTION}>
          {t("open")}
        </button>
      )}

      {open && (
        <div className="space-y-2">
          <textarea
            value={reason}
            rows={3}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("placeholder")}
            className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={pending} onClick={send} className={CARD_ACTION}>
              {t("send")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setOpen(false)}
              className={CARD_ACTION}
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      )}

      {canModerate && (
        <div className="space-y-2 rounded-[14px] border border-hairline bg-bg-tint p-3">
          <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("staffTitle")}</p>
          {!suspended && (
            <>
              <textarea
                value={staffReason}
                rows={2}
                maxLength={500}
                onChange={(e) => setStaffReason(e.target.value)}
                placeholder={t("staffPlaceholder")}
                className="w-full rounded-[14px] border border-hairline bg-card px-3 py-2 text-base"
              />
              <button
                type="button"
                disabled={pending}
                onClick={() => moderate(true)}
                className={CARD_ACTION}
              >
                {t("suspend")}
              </button>
            </>
          )}
          {suspended && (
            <button
              type="button"
              disabled={pending}
              onClick={() => moderate(false)}
              className={CARD_ACTION}
            >
              {t("restore")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
