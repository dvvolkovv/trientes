"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { acceptProductInvite, declineProductInvite } from "@/app/actions/product-members";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";

export type MyInviteCard = {
  id: string;
  productName: string;
  productSlug: string;
  published: boolean;
  blocks: string[];
  stewardName: string | null;
  invitedByName: string | null;
  expiresAt: string;
  companies: { id: string; displayName: string; eligible: boolean }[];
};

/**
 * Принять приглашение к паспорту (слайс ED). Участником становится **организация**
 * (ТЗ 6.1), поэтому предприятие выбирает сам приглашённый: у него их бывает несколько, и
 * выбрать за него нельзя — это выбор того, чьё имя встанет в журнал паспорта.
 *
 * Негодное предприятие показывается с причиной, а не прячется: молчание читалось бы как
 * «у вас нет предприятий» (правило BN).
 */
export function ProductInviteInbox({ locale, invites }: { locale: string; invites: MyInviteCard[] }) {
  const t = useTranslations("cabinetProductInvites");
  const tb = useTranslations("cabinetProducts.blocks");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Единственное годное предприятие выбрано сразу: выбора там нет, и отказ «выберите,
  // какое присоединится» был бы отказом на пустом месте (найдено живым прогоном).
  const [chosen, setChosen] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const i of invites) {
      const eligible = i.companies.filter((c) => c.eligible);
      if (eligible.length === 1) out[i.id] = eligible[0].id;
    }
    return out;
  });
  const [error, setError] = useState<string | null>(null);

  function accept(inviteId: string) {
    const companyId = chosen[inviteId];
    if (!companyId) {
      setError("company_required");
      return;
    }
    setError(null);
    startTransition(async () => {
      const r = await acceptProductInvite({ inviteId, companyId });
      if (r.ok) router.refresh();
      else setError(r.reason);
    });
  }

  function decline(inviteId: string) {
    setError(null);
    startTransition(async () => {
      const r = await declineProductInvite({ inviteId });
      if (r.ok) router.refresh();
      else setError(r.reason);
    });
  }

  return (
    <div className="space-y-4">
      {invites.map((i) => {
        const eligible = i.companies.filter((c) => c.eligible);
        return (
          <div key={i.id} className={CARD_PANEL}>
            <div className="text-[15px] font-bold leading-tight">{i.productName}</div>
            <div className="mt-1 text-[12.5px] text-muted">
              {t("from", { steward: i.stewardName ?? "—", by: i.invitedByName ?? "—" })}
            </div>
            <div className="mt-1 text-[12.5px] text-muted">
              {t("blocks", { blocks: i.blocks.map((b) => tb(b)).join(" · ") })}
            </div>
            <div className="text-[12.5px] text-muted">{t("until", { date: i.expiresAt })}</div>
            {i.published ? (
              <Link href={`/${locale}/product/${i.productSlug}`} className="mt-1 block text-[12.5px] underline">
                {t("openPassport")}
              </Link>
            ) : (
              <div className="mt-1 text-[12.5px] text-muted">{t("draftNote")}</div>
            )}

            {eligible.length === 0 ? (
              <p className="mt-3 text-[12.5px] text-muted">{t("noCompany")}</p>
            ) : (
              <>
                <div className="mt-3 text-[12.5px] font-semibold">{t("chooseCompany")}</div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {eligible.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={chosen[i.id] === c.id}
                      onClick={() => setChosen((prev) => ({ ...prev, [i.id]: c.id }))}
                      className={`${ADMIN_TILE_CHOICE} ${chosen[i.id] === c.id ? "border-accent" : ""}`}
                    >
                      {chosen[i.id] === c.id ? "✓ " : ""}
                      {c.displayName}
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {eligible.length > 0 ? (
                <button type="button" disabled={pending} onClick={() => accept(i.id)} className={ADMIN_BUTTON}>
                  {t("accept")}
                </button>
              ) : null}
              <button type="button" disabled={pending} onClick={() => decline(i.id)} className={ADMIN_BUTTON_SECONDARY}>
                {t("decline")}
              </button>
            </div>
          </div>
        );
      })}
      {error ? <p className="text-[12.5px] font-semibold text-red-500">{t(`errors.${error}`)}</p> : null}
    </div>
  );
}
