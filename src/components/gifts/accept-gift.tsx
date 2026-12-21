"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { acceptGift } from "@/app/actions/gifts";

/**
 * Принятие — **нажатием**, а не открытием страницы (дословно правило GI): `GET` обязан быть
 * безопасным, а префетч браузера и случайный переход сожгли бы подарок, не спросив человека.
 */
export function AcceptGift({ token, locale }: { token: string; locale: string }) {
  const t = useTranslations("gift");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-2">
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await acceptGift(token);
            if (!r.ok) {
              setError(r.reason);
              return;
            }
            router.push(r.kind === "PASS" ? `/${locale}/cabinet/passes` : `/${locale}/cabinet/classes`);
          })
        }
      >
        {pending ? t("accepting") : t("accept")}
      </button>
      {error ? <p className="text-[12.5px] text-down">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
