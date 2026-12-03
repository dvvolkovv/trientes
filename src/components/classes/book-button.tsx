"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { bookClassSlot } from "@/app/actions/classes";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * «Записаться» у строки расписания.
 *
 * Денег тут нет и не обещано: запись занимает место, а платит человек у продавца (та же
 * честная строка, что в кассе CK и в заказе услуги DE). После записи ведём на билет —
 * его и показывают на входе.
 */
export function BookSlotButton({
  slotId,
  locale,
  disabledReason,
}: {
  slotId: string;
  locale: string;
  /** Правило одно (`bookingAllowed`), и считает его сервер: кнопка только показывает. */
  disabledReason?: string | null;
}) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (disabledReason) {
    return <p className="text-[12px] text-muted">{t(`book.blocked.${disabledReason}`)}</p>;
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
            const r = await bookClassSlot({ slotId });
            if (r.ok) {
              router.push(`/${locale}/ticket/${r.ticket}`);
              return;
            }
            setError(r.reason);
          })
        }
      >
        {pending ? t("book.sending") : t("book.action")}
      </button>
      {error ? <p className="text-[12px] text-down">{t(`book.error.${error}`)}</p> : null}
    </div>
  );
}
