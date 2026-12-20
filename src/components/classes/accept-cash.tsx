"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { acceptClassCash } from "@/app/actions/classes";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * «Принял наличные» (слайс FZ) — кнопка того, кто стоит у двери.
 *
 * Деньги и приход — **разные факты и две кнопки** (решение 1 спеки): человек платит и не
 * приходит, приходит и не платит. Поэтому эта кнопка не отмечает приход и не зависит от
 * него, а правило «кто вправе» считает сервер (`cashAcceptAllowed`).
 */
export function AcceptCash({
  bookingId,
  amountLabel,
  onPaid,
}: {
  bookingId: string;
  amountLabel: string;
  /** Сообщить вызывающему: деньги приняты. Карточка скана прячет тогда крупную сумму и
   *  строку «оплата на входе» — после приёма они стали бы подписью-ложью (правило AI). */
  onPaid?: () => void;
}) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [pending, start] = useTransition();

  if (done !== null) {
    return <p className="text-[13px] font-semibold text-up">{t("pay.taken", { number: done })}</p>;
  }

  return (
    <div>
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await acceptClassCash({ bookingId });
            if (!r.ok) {
              setError(t(`pay.error.${r.reason}`));
              return;
            }
            setDone(r.number);
            onPaid?.();
            router.refresh();
          })
        }
      >
        {pending ? t("pay.taking") : t("pay.takeCash", { amount: amountLabel })}
      </button>
      {error ? <p className="mt-1 text-[12px] text-down">{error}</p> : null}
    </div>
  );
}
