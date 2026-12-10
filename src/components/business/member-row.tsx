"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { CompanyRole } from "@prisma/client";
import { updateMemberRole, removeMember, setMemberActsForCompany } from "@/app/actions/company-members";
import { setMemberTeamRole, setMemberPoints } from "@/app/actions/company-team";

export type TeamRoleOption = { id: string; name: string };

type Props = {
  companyId: string;
  userId: string;
  isSelf: boolean;
  displayLabel: string;
  handle: string | null;
  role: CompanyRole;
  canManage: boolean;
  /// Свои роли предприятия (слайс BE) — выбираются тем же списком, что базовые.
  teamRoles?: TeamRoleOption[];
  teamRoleId?: string | null;
  /// Точки предприятия и участок этого члена: пусто — все точки.
  points?: { id: string; name: string }[];
  memberPointIds?: string[];
  /**
   * Профиль специалиста этого человека (слайс DD): есть он или нет и работает
   * ли человек от имени предприятия. Карточка принадлежит ему — предприятие её
   * не правит, а только решает, говорить ли от своего имени.
   */
  specialist?: { username: string; enabled: boolean } | null;
  actsForCompany?: boolean;
  locale?: string;
};

export function MemberRow({
  companyId,
  userId,
  isSelf,
  displayLabel,
  handle,
  role,
  canManage,
  teamRoles = [],
  teamRoleId = null,
  points = [],
  memberPointIds = [],
  specialist = null,
  actsForCompany = false,
  locale = "en",
}: Props) {
  const t = useTranslations("business.members");
  const ts = useTranslations("cabinetTeam.scope");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [scope, setScope] = useState<string[]>(memberPointIds);
  const [acts, setActs] = useState(actsForCompany);

  function changeChoice(value: string) {
    startTransition(async () => {
      const r = value.startsWith("role:")
        ? await setMemberTeamRole({ companyId, userId, roleId: value.slice(5) })
        : await updateMemberRole({ companyId, userId, role: value as CompanyRole });
      if (r.ok) router.refresh();
      else alert(t(`errors.${r.reason}`));
    });
  }

  function saveScope() {
    startTransition(async () => {
      const r = await setMemberPoints({ companyId, userId, pointIds: scope });
      if (r.ok) router.refresh();
      else alert(ts(`errors.${r.reason}`));
    });
  }

  function toggleActs(next: boolean) {
    startTransition(async () => {
      const r = await setMemberActsForCompany({ companyId, userId, value: next });
      if (r.ok) {
        setActs(next);
        router.refresh();
      } else alert(t(`errors.${r.reason}`));
    });
  }

  function remove() {
    if (!confirm(t("confirmRemove", { name: displayLabel }))) return;
    startTransition(async () => {
      const r = await removeMember({ companyId, userId });
      if (r.ok) router.refresh();
      else alert(t(`errors.${r.reason}`));
    });
  }

  const choice = teamRoleId ? `role:${teamRoleId}` : role;
  const roleLabel = teamRoleId ? (teamRoles.find((x) => x.id === teamRoleId)?.name ?? t(`role.${role}`)) : t(`role.${role}`);

  return (
    <div className="border border-hairline rounded-md px-3 py-2.5">
    {/* `flex-wrap`: на 280 px выбор роли и кнопки не помещались в одну строку с
        именем и выталкивали страницу вбок. Перенос дешевле прокрутки. */}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="font-medium truncate">
          {displayLabel}
          {isSelf ? <span className="text-xs text-muted ms-2">{t("you")}</span> : null}
        </div>
        {handle ? <div className="text-xs text-muted truncate">{handle}</div> : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {canManage ? (
          <select
            value={choice}
            disabled={pending}
            aria-label={t("title")}
            onChange={(e) => changeChoice(e.target.value)}
            className="text-xs px-2 py-1 rounded-md border border-hairline bg-bg-tint disabled:opacity-50"
          >
            <option value="VIEWER">{t("role.VIEWER")}</option>
            <option value="EDITOR">{t("role.EDITOR")}</option>
            <option value="OWNER">{t("role.OWNER")}</option>
            {teamRoles.map((r) => (
              <option key={r.id} value={`role:${r.id}`}>
                {r.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-xs px-2 py-1 rounded-md bg-bg-tint text-muted">{roleLabel}</span>
        )}
        {canManage ? (
          <button
            type="button"
            disabled={pending}
            onClick={remove}
            className="text-xs px-2 py-1 rounded-md border border-hairline text-red-500 hover:bg-red-500/10 disabled:opacity-50"
          >
            {t("remove")}
          </button>
        ) : null}
      </div>
    </div>

      {/* Специалист в команде (слайс DD). Ссылка ведёт на его публичную
          карточку: предприятие её видит, но не правит — профиль принадлежит
          человеку. Переключатель — то самое «может принимать заказы от имени
          компании» из ТЗ, и включает его только владелец. */}
      {specialist ? (
        <div className="mt-2 rounded-md border border-hairline bg-bg-tint px-3 py-2">
          <a
            href={`/${locale}/pro/${specialist.username}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold underline hover:text-accent"
          >
            {t("specialistProfile")}
          </a>
          {canManage ? (
            <label className="mt-2 flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={acts}
                disabled={pending}
                onChange={(e) => toggleActs(e.target.checked)}
                className="mt-1"
              />
              <span>
                {t("actsForCompany")}
                <span className="block text-xs text-muted">{t("actsForCompanyHint")}</span>
              </span>
            </label>
          ) : acts ? (
            <div className="mt-1 text-xs text-muted">{t("actsForCompanyOn")}</div>
          ) : null}
        </div>
      ) : null}

      {canManage && points.length > 0 && role !== "OWNER" ? (
        <details className="mt-2">
          <summary className="text-xs text-muted cursor-pointer">
            {scope.length === 0 ? ts("all") : ts("some", { count: scope.length })}
          </summary>
          <p className="text-xs text-muted mt-2">{ts("hint")}</p>
          <ul className="mt-2 space-y-1">
            {points.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={scope.includes(p.id)}
                    disabled={pending}
                    onChange={(e) =>
                      setScope((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)))
                    }
                  />
                  <span className="truncate">{p.name}</span>
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={pending}
            onClick={saveScope}
            className="mt-3 h-12 px-4 rounded-md border border-hairline text-sm font-medium hover:border-accent disabled:opacity-50"
          >
            {ts("save")}
          </button>
        </details>
      ) : null}
    </div>
  );
}
