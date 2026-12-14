"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { inviteMember } from "@/app/actions/company-members";
import type { CompanyRole } from "@prisma/client";

/**
 * Приглашение в команду (фаза 10, согласие — DD).
 *
 * С слайса GG форму открывает и экран предложения специалисту: ТЗ говорит
 * «прямо из чата отправляет предложение о найме — после принятия создаётся
 * членство», и зовётся **та же** дверь, а не копия её логики (правило BI). Имя
 * входа тогда подставлено — набирать его второй раз незачем.
 */
export function InviteMemberForm({
  companyId,
  initialIdentifier = "",
}: {
  companyId: string;
  initialIdentifier?: string;
}) {
  const t = useTranslations("business.members");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [role, setRole] = useState<CompanyRole>("EDITOR");
  const [error, setError] = useState<string | null>(null);
  /**
   * Исход разный, и слова разные (слайс DD): нового человека мы **позвали** —
   * он ещё не в команде, пока не нажмёт «принять»; уже работающему просто
   * сменили роль. Одна фраза на оба случая обманывала бы в первом.
   */
  const [success, setSuccess] = useState<"invited" | "role_updated" | null>(null);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setSuccess(null);
        startTransition(async () => {
          const r = await inviteMember({ companyId, identifier, role });
          if (r.ok) {
            setIdentifier("");
            setSuccess(r.state ?? "invited");
            router.refresh();
          } else {
            setError(r.reason);
          }
        });
      }}
      className="flex flex-wrap gap-2 items-stretch border border-hairline rounded-md p-3 bg-card-alt"
    >
      <input
        value={identifier}
        onChange={(e) => setIdentifier(e.target.value)}
        placeholder={t("identifierPlaceholder")}
        className="flex-1 min-w-[180px] px-3 py-2 rounded-md border border-hairline bg-bg-tint text-sm"
      />
      <select
        value={role}
        onChange={(e) => setRole(e.target.value as CompanyRole)}
        className="px-3 py-2 rounded-md border border-hairline bg-bg-tint text-sm"
      >
        <option value="VIEWER">{t("role.VIEWER")}</option>
        <option value="EDITOR">{t("role.EDITOR")}</option>
        <option value="OWNER">{t("role.OWNER")}</option>
      </select>
      <button
        type="submit"
        disabled={pending || identifier.trim().length < 2}
        className="px-4 py-2 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
      >
        {pending ? t("inviting") : t("invite")}
      </button>
      {error ? <p className="basis-full text-red-500 text-xs">{t(`errors.${error}`)}</p> : null}
      {success ? (
        <p className="basis-full text-green-500 text-xs">
          {success === "invited" ? t("inviteSentPending") : t("inviteSuccess")}
        </p>
      ) : null}
    </form>
  );
}
