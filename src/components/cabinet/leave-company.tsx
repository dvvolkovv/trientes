"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { leaveCompany } from "@/app/actions/company-membership";
import { CARD_ACTION } from "@/lib/company-card-ui";

/**
 * Уход из команды по своей воле (слайс DD, ТЗ: «привязка снимается админом или
 * самим человеком»).
 *
 * Подтверждение — второе нажатие той же кнопки (приём BT), а не диалог: на
 * телефоне диалог это ещё один экран ради одного слова. Профиль специалиста,
 * рейтинг и история работ остаются у человека — об этом прямо сказано рядом.
 */
export function LeaveCompanyButton({
  companyId,
  companyName,
  locale,
}: {
  companyId: string;
  companyName: string;
  locale: string;
}) {
  const t = useTranslations("cabinet.companies");
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [pending, startTransition] = useTransition();

  return (
    <div className="mt-6">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!armed) {
            setArmed(true);
            return;
          }
          startTransition(async () => {
            const r = await leaveCompany({ companyId });
            if (r.ok) router.push(`/${locale}/cabinet/companies`);
            else {
              setArmed(false);
              alert(t(`leaveErrors.${r.reason}`));
            }
          });
        }}
        className={`${CARD_ACTION} max-w-[420px] ${armed ? "border-down text-down" : ""}`}
      >
        {armed ? t("leaveConfirm", { company: companyName }) : t("leave")}
      </button>
    </div>
  );
}
