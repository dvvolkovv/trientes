"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { rescheduleClassBooking } from "@/app/actions/classes";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * «Перенести запись» (ТЗ WPP 12.6, слайс EJ) — раскрывающийся список занятий того же
 * предложения. Вариантов нет вовсе — компонента нет: кнопка, за которой пустой список,
 * хуже её отсутствия (правило BI).
 */
export function RescheduleBooking({
  bookingId,
  options,
  session = false,
}: {
  bookingId: string;
  /** Запись к мастеру или в аренду (JF): слова «сеанса», а не «занятия». */
  session?: boolean;
  options: { id: string; label: string }[];
}) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (options.length === 0) return null;
  return (
    <div className="space-y-2">
      <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen((v) => !v)} disabled={pending}>
        {t(session ? "session.myBookings.reschedule" : "myBookings.reschedule")}
      </button>
      {open ? (
        <div className="space-y-2 rounded-[18px] border border-hairline p-3">
          <p className="text-[12px] text-muted">{t(session ? "session.myBookings.rescheduleHint" : "myBookings.rescheduleHint")}</p>
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              className={ADMIN_BUTTON}
              disabled={pending}
              onClick={() => {
                setError(null);
                start(async () => {
                  const r = await rescheduleClassBooking({ bookingId, toSlotId: o.id });
                  if (r.ok) {
                    setOpen(false);
                    router.refresh();
                  } else setError(r.reason);
                });
              }}
            >
              <span className="num">{o.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      {error ? <p className="text-[12px] text-down">{t(`myBookings.error.${error}`)}</p> : null}
    </div>
  );
}
