"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { acceptClassWaitlistOffer, leaveClassWaitlist } from "@/app/actions/classes";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Моя очередь на занятии (слайс EA): «вы третий» или живое приглашение «место свободно
 * для вас до 19:40».
 *
 * Приглашение принимает **человек**, а не часы: автозапись сделала бы его обязанным
 * прийти (а не пришёл — «неявка» в его истории), тогда как место он мог уже найти в
 * другой студии.
 */
export function WaitlistEntryActions({
  entryId,
  offered,
  locale,
}: {
  entryId: string;
  offered: boolean;
  locale: string;
}) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {offered ? (
          <button
            type="button"
            className={ADMIN_BUTTON}
            disabled={pending}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await acceptClassWaitlistOffer({ entryId });
                if (r.ok) {
                  router.push(`/${locale}/ticket/${r.ticket}`);
                  return;
                }
                setError(r.reason);
              })
            }
          >
            {pending ? t("waitlist.accepting") : t("waitlist.accept")}
          </button>
        ) : null}
        <button
          type="button"
          className={ADMIN_BUTTON_SECONDARY}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await leaveClassWaitlist({ entryId });
              if (r.ok) router.refresh();
              else setError(r.reason);
            })
          }
        >
          {t("waitlist.leave")}
        </button>
      </div>
      {error ? <p className="text-[12px] text-down">{t(`waitlist.error.${error}`)}</p> : null}
    </div>
  );
}
