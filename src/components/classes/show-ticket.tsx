"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { issueTicketLink } from "@/app/actions/classes";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * «Показать билет». Прежний адрес восстановить нечем — в базе только sha256, — поэтому
 * нажатие выдаёт новую ссылку и гасит прежнюю (приём копии чека CK). Ссылка показывается
 * здесь же: по ней открывается билет с QR.
 */
export function ShowTicket({ bookingId, locale }: { bookingId: string; locale: string }) {
  const t = useTranslations("classes");
  const [href, setHref] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (href) {
    return (
      <Link href={href} className={ADMIN_BUTTON}>
        {t("myBookings.openTicket")}
      </Link>
    );
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await issueTicketLink({ bookingId, locale });
            if (r.ok) setHref(r.url);
            else setError(r.reason);
          })
        }
      >
        {pending ? t("myBookings.ticketPending") : t("myBookings.showTicket")}
      </button>
      {error ? <p className="text-[12px] text-down">{t(`myBookings.error.${error}`)}</p> : null}
    </div>
  );
}
