"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { claimRecommendation } from "@/app/actions/referrals";

/**
 * «Закрепить за мной и открыть товар» (слайс GI).
 *
 * Нажатие, а не открытие страницы: `GET` обязан быть безопасным, а одноразовую ссылку
 * не должен сжигать ни префетч браузера, ни случайный заход.
 *
 * Уже закреплённую за этим же человеком ссылку эта кнопка не рисует вовсе: страница
 * говорит ему, что ссылка его, и ведёт на товар одной ссылкой — две кнопки с одним
 * словом «Открыть товар» сделали бы нажатие неоднозначным (правило AI).
 */
export function ClaimReferral({ code, locale }: { code: string; locale: string }) {
  const t = useTranslations("referrals");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={ADMIN_BUTTON}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await claimRecommendation(code);
            if (!res.ok) {
              setError(t(`error.${res.reason}`));
              return;
            }
            router.push(`/${locale}/product/${res.slug}`);
          })
        }
      >
        {pending ? t("landing.claiming") : t("landing.claim")}
      </button>
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
    </>
  );
}
