import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { loadViewerAccess } from "@/lib/authz/guard";
import { visibleQueues } from "@/lib/authz/policy";
import { AdminNav } from "@/components/admin/nav";
import { CaseRowCard } from "@/components/admin/case-row";
import { queueOfSubject } from "@/lib/cases/queues";
import {
  INBOX_LIMIT,
  inboxHref,
  overdueWhere,
  parseInboxFilter,
  sortInbox,
  subjectTypesFor,
} from "@/lib/cases/inbox";
import { slaState } from "@/lib/cases/sla";
import { formatHandled } from "@/lib/cases/time";
import { OPEN_STATUSES } from "@/lib/cases/types";
import { ADMIN_COLUMN, ADMIN_PILL, ADMIN_TAB_STRIP, adminChoiceLook } from "@/lib/admin-ui";
import { readViewerSectionColors } from "@/lib/admin-appearance";
import { sectionColorHex } from "@/lib/section-colors";

export const dynamic = "force-dynamic";

/**
 * Главный экран админки (слайс GX): все выданные очереди одним списком с тремя
 * отборами — очередь, свои дела, просроченные.
 *
 * Отбор живёт в адресе, а не в состоянии браузера: страница серверная, и ссылку
 * на «мои просроченные» можно переслать смене. Строка дела — та же `CaseRowCard`,
 * что в очереди: вторая сборка разошлась бы с первой (урок BX).
 */
export default async function AdminInboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("admin");
  const now = new Date();

  const access = await loadViewerAccess();
  const allowed = access ? visibleQueues(access, now) : [];
  const colors = await readViewerSectionColors();
  const filter = parseInboxFilter(query, allowed);
  const subjectTypes = subjectTypesFor(allowed, filter.queue);

  const cases =
    subjectTypes.length === 0
      ? []
      : await prisma.complianceCase.findMany({
          where: {
            subjectType: { in: subjectTypes },
            status: { in: OPEN_STATUSES },
            ...(filter.mine && access ? { assigneeId: access.userId } : {}),
            ...(filter.late ? overdueWhere(now) : {}),
          },
          orderBy: { dueAt: "asc" },
          take: INBOX_LIMIT,
          include: { assignee: { select: { name: true, username: true } } },
        });

  const unreadRows = cases.length
    ? await prisma.caseMessage.groupBy({
        by: ["caseId"],
        where: { caseId: { in: cases.map((c) => c.id) }, side: "APPLICANT", readByStaffAt: null },
        _count: { _all: true },
      })
    : [];
  const unreadByCase = new Map(unreadRows.map((r) => [r.caseId, r._count._all]));
  const rows = sortInbox(cases, now);

  const pill = (label: string, active: boolean, href: string, key: string, colorKey?: string) => {
    const look = adminChoiceLook(colorKey ? sectionColorHex(colors, colorKey) : null, active);
    return (
      <Link
        key={key}
        href={href}
        aria-current={active ? "page" : undefined}
        style={look.style}
        className={`${ADMIN_PILL} ${look.className}`}
      >
        {label}
      </Link>
    );
  };

  return (
    <div className={ADMIN_COLUMN}>
      <AdminNav locale={locale} active="inbox" />
      <header className="mb-6 text-center">
        <h1 className="mb-1 text-[32px] font-bold tracking-[-0.03em]">{t("inbox.title")}</h1>
        <p className="text-sm text-muted">{t("inbox.subtitle", { count: rows.length })}</p>
      </header>

      {allowed.length === 0 ? (
        <p className="text-center text-sm text-muted">{t("errors.no_access")}</p>
      ) : (
        <>
          <div className="-mx-4 mb-2 md:mx-0">
            <div className={ADMIN_TAB_STRIP}>
              {pill(t("inbox.mine"), filter.mine, inboxHref(locale, { ...filter, mine: !filter.mine }), "mine")}
              {pill(t("inbox.late"), filter.late, inboxHref(locale, { ...filter, late: !filter.late }), "late")}
            </div>
          </div>
          <div className="-mx-4 mb-6 md:mx-0">
            <div className={`${ADMIN_TAB_STRIP} pt-0`}>
              {pill(t("inbox.allQueues"), filter.queue === null, inboxHref(locale, { ...filter, queue: null }), "all")}
              {allowed.map((key) =>
                pill(
                  t(`queues.names.${key}`),
                  filter.queue === key,
                  inboxHref(locale, { ...filter, queue: key }),
                  key,
                  key,
                ),
              )}
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="rounded-[20px] border border-hairline bg-card p-8 text-center text-muted">
              {t("inbox.empty")}
            </div>
          ) : (
            <div className="flex flex-col gap-3 pb-10">
              {rows.map((c) => {
                const s = slaState({
                  now,
                  dueAt: c.dueAt,
                  slaSeconds: c.slaSeconds,
                  clockStoppedAt: c.clockStoppedAt,
                });
                const d = Math.floor(s.remainingSeconds / 86400);
                const h = Math.floor((s.remainingSeconds % 86400) / 3600);
                const queue = queueOfSubject(c.subjectType);
                return (
                  <CaseRowCard
                    key={c.id}
                    href={`/${locale}/admin/cases/${c.id}`}
                    // В сводном списке у строки обязан быть виден её ряд: без имени
                    // очереди «Sangita» и «ALTA» ничем не отличаются от жалобы.
                    title={`${queue ? `${queue.icon} ` : ""}${c.title}`}
                    statusLabel={t(`case.status.${c.status}`)}
                    sla={s.state}
                    slaLabel={
                      s.state === "late"
                        ? t("queues.late")
                        : s.state === "paused"
                          ? t("queues.paused")
                          : t("queues.left", { d, h })
                    }
                    assigneeLabel={c.assignee ? (c.assignee.name ?? c.assignee.username) : null}
                    handledLabel={formatHandled(c.handledSeconds, {
                      h: t("case.handledUnits.h"),
                      m: t("case.handledUnits.m"),
                    })}
                    unreadLabel={
                      unreadByCase.get(c.id)
                        ? t("queues.unread", { count: unreadByCase.get(c.id)! })
                        : null
                    }
                  />
                );
              })}
              {rows.length >= INBOX_LIMIT ? (
                <p className="text-center text-xs text-muted">
                  {t("inbox.limit", { count: INBOX_LIMIT })}
                </p>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
