import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { readCompanyDossiers } from "@/lib/specialists/dossier-read";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Досье специалистов глазами нанимателя (слайс DF).
 *
 * Раздел охраняется правом `hiring` — тем же, которым CH отдал кадровику
 * приглашения в команду: ТЗ прямо называет роль «компания-наниматель:
 * знакомится со специалистами, запрашивает доступ к досье, нанимает».
 * Своего, четырнадцатого раздела прав не заводим (правило BE).
 *
 * **Членство в команде доступа не даёт** (дословно ТЗ): предприятие, которое уже
 * наняло человека, просит доступ так же, как чужое — диплом принадлежит
 * человеку, а работа у предприятия не согласие показать бумаги.
 */
export default async function CompanyDossiersPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("dossier");
  const format = await getFormatter();
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!can(permissions, "hiring", "VIEW")) notFound();

  const rows = await readCompanyDossiers(company.id);
  const base = `/${locale}/cabinet/companies/${company.id}`;

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-5`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={`${base}/g/order`} className="text-[12px] text-muted underline">
          <DirArrow back /> {company.displayName}
        </Link>
        <h1 className="mt-2 text-[26px] font-bold tracking-[-0.03em]">🎓 {t("company.title")}</h1>
        <p className="mt-1 text-sm text-muted">{t("company.subtitle")}</p>
      </div>

      {rows.length === 0 ? (
        <div className="space-y-3">
          <p className="text-[13px] text-muted">{t("company.none")}</p>
          <Link
            href={`/${locale}/pro`}
            className="flex h-12 items-center justify-center rounded-[14px] border border-hairline bg-card-alt px-4 text-sm font-semibold transition-colors hover:border-accent/60"
          >
            {t("company.findPro")}
          </Link>
        </div>
      ) : (
        <div className="grid gap-2">
          {rows.map((row) => {
            const live = row.status === "GRANTED";
            const inner = (
              <>
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-hairline bg-card-alt">
                    {row.avatarUrl ? (
                      // Снимок бывает и с чужого хоста (Google, GitHub) — обычный <img>.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={row.avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-[15px] font-bold text-muted">
                        {(row.displayName || row.username).trim().slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold [overflow-wrap:anywhere]">
                      {row.displayName}
                    </div>
                    <div className="num text-[12px] text-muted">@{row.username}</div>
                  </div>
                </div>
                <div className="mt-2 text-[12.5px] text-muted [overflow-wrap:anywhere]">
                  {t(`company.status.${row.status}`)}
                  {live ? ` · ${t("access.openDocs", { count: row.openDocs })}` : ""}
                  {row.blocked ? ` · ${t("company.blocked")}` : ""}
                  {" · "}
                  <span className="num">{format.dateTime(row.requestedAt, { dateStyle: "short" })}</span>
                </div>
              </>
            );
            return live ? (
              <Link
                key={row.accessId}
                href={`${base}/dossiers/${row.username}`}
                className="rounded-[18px] border border-hairline bg-card px-4 py-3 transition-colors hover:border-accent/60"
              >
                {inner}
              </Link>
            ) : (
              // Нечего открывать — значит и ссылки нет: кнопка, за которой 404,
              // хуже её отсутствия (правило BI).
              <div key={row.accessId} className="rounded-[18px] border border-hairline bg-card px-4 py-3">
                {inner}
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[12px] text-muted">{t("company.note")}</p>
    </main>
  );
}
