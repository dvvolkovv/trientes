"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { acceptCompanyInvite, declineCompanyInvite } from "@/app/actions/company-membership";
import { CARD_ACTION, CARD_ACTION_PRIMARY, CARD_PANEL } from "@/lib/company-card-ui";

export type InviteCard = {
  id: string;
  company: string;
  role: string;
  logoUrl: string | null;
};

/**
 * Приглашения в команду предприятия глазами человека (слайс DD).
 *
 * Шаг, которого до слайса не было вовсе: предприятие вписывало имя входа и
 * членство возникало само. Теперь без этого нажатия привязки нет — а вместе с
 * привязкой в публичной карточке специалиста появляется чужое имя.
 */
export function CompanyInviteInbox({ invites }: { invites: InviteCard[] }) {
  const t = useTranslations("cabinet.companies.invites");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (invites.length === 0) return null;

  function act(id: string, accept: boolean) {
    startTransition(async () => {
      const r = accept
        ? await acceptCompanyInvite({ inviteId: id })
        : await declineCompanyInvite({ inviteId: id });
      if (r.ok) router.refresh();
      else alert(t(`errors.${r.reason}`));
    });
  }

  return (
    <section className="space-y-3">
      {invites.map((i) => (
        <div key={i.id} className={CARD_PANEL}>
          <div className="flex items-start gap-3">
            {i.logoUrl ? (
              // Логотип предприятия бывает и чужого хоста — обычный <img>.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={i.logoUrl}
                alt=""
                className="h-10 w-10 shrink-0 rounded-[10px] border border-hairline object-cover"
              />
            ) : null}
            <div className="min-w-0">
              <div className="text-[15px] font-bold leading-tight">{t("title", { company: i.company })}</div>
              <div className="mt-0.5 text-[12.5px] text-muted">{t("role", { role: i.role })}</div>
            </div>
          </div>
          <p className="mt-2 text-[12.5px] text-muted">{t("hint")}</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={pending} onClick={() => act(i.id, true)} className={CARD_ACTION_PRIMARY}>
              {t("accept")}
            </button>
            <button type="button" disabled={pending} onClick={() => act(i.id, false)} className={CARD_ACTION}>
              {t("decline")}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
