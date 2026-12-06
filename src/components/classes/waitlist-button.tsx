"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { joinClassWaitlist } from "@/app/actions/classes";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * «Встать в лист ожидания» у заполненного занятия (слайс EA).
 *
 * Правило одно (`waitlistAllowed`), и считает его сервер: кнопка только показывает. Не
 * годится — вместо кнопки стоят слова, а не погашенная кнопка (правило BI «обманка хуже
 * отказа», и дефект «кнопка гасла без объяснения» из BG).
 */
export function WaitlistButton({
  slotId,
  disabledReason,
}: {
  slotId: string;
  disabledReason?: string | null;
}) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (disabledReason) {
    return <p className="text-[12px] text-muted">{t(`waitlist.blocked.${disabledReason}`)}</p>;
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        className={ADMIN_BUTTON_SECONDARY}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await joinClassWaitlist({ slotId });
            if (r.ok) router.refresh();
            else setError(r.reason);
          })
        }
      >
        {pending ? t("waitlist.joining") : t("waitlist.join")}
      </button>
      <p className="text-[11.5px] text-muted">{t("waitlist.hint")}</p>
      {error ? <p className="text-[12px] text-down">{t(`waitlist.error.${error}`)}</p> : null}
    </div>
  );
}
