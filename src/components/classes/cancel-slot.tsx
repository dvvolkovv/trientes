"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cancelClassSlot } from "@/app/actions/classes";
import { ADMIN_BUTTON_DANGER } from "@/lib/admin-ui";

/**
 * Отмена занятия. Подтверждение — **причина словами**, а не второе нажатие: причину
 * получат записавшиеся, и она же ложится в журнал (тот же разбор, что у отмены чека CK).
 */
export function CancelSlot({ slotId }: { slotId: string }) {
  const t = useTranslations("cabinetClasses");
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";

  if (!asking) {
    return (
      <button type="button" className={ADMIN_BUTTON_DANGER} onClick={() => setAsking(true)}>
        {t("cancelSlot.open")}
      </button>
    );
  }

  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("cancelSlot.reason")}</span>
        <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button
        type="button"
        className={ADMIN_BUTTON_DANGER}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await cancelClassSlot({ slotId, reason });
            if (r.ok) router.refresh();
            else setError(r.reason);
          })
        }
      >
        {pending ? t("cancelSlot.sending") : t("cancelSlot.submit")}
      </button>
      {error ? <p className="text-[12px] text-down">{t(`cancelSlot.error.${error}`)}</p> : null}
    </div>
  );
}
