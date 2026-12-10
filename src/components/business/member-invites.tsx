"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { revokeMemberInvite } from "@/app/actions/company-members";
import { intlLocale } from "@/lib/locales";

export type PendingInvite = {
  id: string;
  handle: string;
  role: string;
  expiresAt: string;
};

/**
 * Ждущие согласия приглашения по имени входа (слайс DD). До согласия человека
 * привязки нет вовсе, поэтому список стоит отдельно от состава команды: это не
 * сотрудники, а отправленные письма.
 */
export function MemberInvites({
  companyId,
  invites,
  canManage,
}: {
  companyId: string;
  invites: PendingInvite[];
  canManage: boolean;
}) {
  const t = useTranslations("business.members.pending");
  // Дата — в формате языка страницы, а не браузера: `toLocaleDateString()` без
  // языка на русской странице печатал «12/17/2026» (поймано живым прогоном).
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (invites.length === 0) return null;

  function revoke(inviteId: string) {
    startTransition(async () => {
      const r = await revokeMemberInvite({ companyId, inviteId });
      if (r.ok) router.refresh();
      else alert(t(`errors.${r.reason}`));
    });
  }

  return (
    <section className="mt-4 rounded-md border border-hairline p-3">
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      <p className="mt-1 text-xs text-muted">{t("hint")}</p>
      <ul className="mt-3 space-y-2">
        {invites.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{i.handle}</div>
              <div className="text-xs text-muted">
                {t("row", {
                  role: i.role,
                  date: new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium" }).format(
                    new Date(i.expiresAt),
                  ),
                })}
              </div>
            </div>
            {canManage ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => revoke(i.id)}
                className="rounded-md border border-hairline px-2 py-1 text-xs text-red-500 hover:bg-red-500/10 disabled:opacity-50"
              >
                {t("revoke")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
