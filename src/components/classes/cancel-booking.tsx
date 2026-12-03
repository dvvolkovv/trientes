"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cancelClassBooking } from "@/app/actions/classes";
import { ADMIN_BUTTON_DANGER } from "@/lib/admin-ui";

/**
 * «Отменить запись» — второе нажатие той же кнопки вместо диалога (приём BT): на
 * телефоне диалог это ещё один экран ради одного слова.
 */
export function CancelBooking({ bookingId }: { bookingId: string }) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-1">
      <button
        type="button"
        className={ADMIN_BUTTON_DANGER}
        disabled={pending}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          setError(null);
          start(async () => {
            const r = await cancelClassBooking({ bookingId });
            if (r.ok) router.refresh();
            else setError(r.reason);
          });
        }}
      >
        {armed ? t("myBookings.cancelConfirm") : t("myBookings.cancel")}
      </button>
      {error ? <p className="text-[12px] text-down">{t(`myBookings.error.${error}`)}</p> : null}
    </div>
  );
}
