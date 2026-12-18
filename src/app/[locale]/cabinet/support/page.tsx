import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import Link from "next/link";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { prisma } from "@/lib/prisma";
import { readMySupport, supportQuota } from "@/lib/support/read";
import { SUPPORT_PER_DAY } from "@/lib/support/rules";
import { SupportForm } from "@/components/cabinet/support-form";

export const dynamic = "force-dynamic";

/**
 * «Поддержка» (слайс GY, ТЗ аналитика: «кнопка „Написать в поддержку“ в личном
 * кабинете; обращение становится делом в очереди „Поддержка“»).
 *
 * Своей переписки у обращения нет: ответ приходит ниткой дела (AO), и «Открыть» ведёт
 * ровно туда. Поэтому здесь только подача и состояние — второго места для тех же
 * реплик мы не заводим (правило BW).
 */
export default async function CabinetSupportPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/support");
  const [t, tc, format] = await Promise.all([
    getTranslations("cabinetSupport"),
    getTranslations(),
    getFormatter(),
  ]);

  const [rows, quota, companies] = await Promise.all([
    readMySupport(user.id),
    supportQuota(user.id),
    prisma.companyMember.findMany({
      where: { userId: user.id },
      select: { company: { select: { id: true, displayName: true } } },
      orderBy: { createdAt: "asc" },
      take: 10,
    }),
  ]);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={tc("cabinet.kicker")}
      title={t("title")}
      backLabel={tc("cabinet.hub.back")}
    >
      <p className="text-sm leading-snug text-muted">{t("subtitle")}</p>

      <SupportForm
        locale={locale}
        companies={companies.map((m) => ({ id: m.company.id, name: m.company.displayName }))}
        left={quota.left}
        max={SUPPORT_PER_DAY}
      />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-muted">
          {t("listTitle")}
        </h2>
        {rows.length === 0 ? (
          <p className="text-sm text-muted">{t("empty")}</p>
        ) : (
          rows.map((row) => (
            <div key={row.id} className="rounded-[22px] border border-hairline bg-card p-4">
              <p className="text-sm font-semibold">{tc(`support.topic.${row.topic}`)}</p>
              <p className="num mt-1 text-xs text-muted">
                {format.dateTime(row.createdAt, { dateStyle: "medium", timeStyle: "short" })}
                {" · "}
                {t(`state.${row.state}`)}
              </p>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-snug">{row.body}</p>
              {row.closedReason ? (
                <p className="mt-2 text-xs leading-snug text-muted">
                  {t("reason", { reason: row.closedReason })}
                </p>
              ) : null}
              {row.caseId ? (
                <Link
                  href={`/${locale}/cabinet/cases/${row.caseId}`}
                  className={`${ADMIN_BUTTON_SECONDARY} mt-3`}
                >
                  {t("open")}
                </Link>
              ) : null}
            </div>
          ))
        )}
      </section>

      <p className="text-xs leading-snug text-muted">{t("hint")}</p>
    </CabinetSectionShell>
  );
}
