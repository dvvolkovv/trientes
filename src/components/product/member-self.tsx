"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { leaveProductMembership } from "@/app/actions/product-members";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Своё участие в чужом паспорте (слайс ED): какие блоки открыты и кнопка уйти.
 *
 * Уйти — право участника (приём «покинуть команду» в DD): доступ дали ему, и держать
 * человека в чужом паспорте против его воли незачем. Подтверждение — второе нажатие той
 * же кнопки (приём BT): диалог на телефоне это ещё один экран ради одного слова.
 */
export function MemberSelfBlock({
  companyId,
  productId,
  blocks,
}: {
  companyId: string;
  productId: string;
  blocks: string[];
}) {
  const t = useTranslations("cabinetProducts.members");
  const tb = useTranslations("cabinetProducts.blocks");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function leave() {
    if (!armed) {
      setArmed(true);
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await leaveProductMembership({ companyId, productId });
      if (r.ok) router.refresh();
      else setError(r.reason);
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-[12.5px] text-muted">
        {t("mineLine", { blocks: blocks.map((b) => tb(b)).join(" · ") })}
      </p>
      <p className="text-[12.5px] text-muted">{t("mineHint")}</p>
      <button type="button" disabled={pending} onClick={leave} className={ADMIN_BUTTON_SECONDARY}>
        {armed ? t("leaveConfirm") : t("leave")}
      </button>
      {error ? <p className="text-[12.5px] font-semibold text-red-500">{t(`errors.${error}`)}</p> : null}
    </div>
  );
}
