import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { ADMIN_COLUMN, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { prisma } from "@/lib/prisma";
import { expiryState, visibleDocIds } from "@/lib/specialists/dossier";
import { readAccessRow, readOwnDocs, recordDossierView } from "@/lib/specialists/dossier-read";
import { specialistDisplayName } from "@/lib/specialists/read";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Само досье глазами нанимателя (слайс DF).
 *
 * Доступ читается из базы при каждом открытии (правило AS): отозванный
 * действует тем же сеансом. Открытие пишется в журнал человека строкой **без
 * документа** — «заходил, но файлы не открывал» это отдельный факт, и ТЗ просит
 * видеть, кто и когда смотрел.
 *
 * Файл отдаётся маршрутом с тем же `?company=`: предприятие называет сам
 * запрашивающий, а не мы догадкой «любое его предприятие» — человек бывает в
 * двух, и одному открыто, другому нет.
 */
export default async function CompanyDossierPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; username: string }>;
}) {
  const { locale, id, username } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("dossier");
  const format = await getFormatter();
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!can(permissions, "hiring", "VIEW")) notFound();

  const person = await prisma.user.findFirst({
    where: { username: username.trim().toLowerCase() },
    select: {
      id: true,
      username: true,
      firstName: true,
      lastName: true,
      name: true,
      image: true,
      specialistProfile: { select: { enabled: true, headline: true } },
      // Профессии — его направлений (слайс GF). Пауза считается: кадровику важно
      // «чем он занимается», а не «берёт ли заказы прямо сейчас».
      specialistServices: {
        where: { status: { in: ["ACTIVE", "PAUSED"] } },
        select: { skill: true },
      },
    },
  });
  if (!person || !person.username) notFound();

  const access = await readAccessRow(company.id, person.id);
  // Нет живого доступа — страницы нет вовсе: «вам отказано» на отдельном экране
  // ничего не добавляет, состояние видно в списке раздела.
  if (!access || access.status !== "GRANTED") notFound();

  const all = await readOwnDocs(person.id);
  const openIds = new Set(visibleDocIds(access, all.map((d) => d.id)));
  const docs = all.filter((d) => openIds.has(d.id));

  await recordDossierView(access.id, userId, null);

  const now = new Date();
  const base = `/${locale}/cabinet/companies/${company.id}`;
  const rubric = (d: { kind: string; kindCustom: string | null }) =>
    d.kind === "other" && d.kindCustom ? d.kindCustom : t(`kind.${d.kind}`);

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-5`}>
      <CabinetBackButton locale={locale} />
      <div>
        <Link href={`${base}/dossiers`} className="text-[12px] text-muted underline">
          <DirArrow back /> {t("company.title")}
        </Link>
        <h1 className="mt-2 text-[26px] font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
          {specialistDisplayName(person) || person.username}
        </h1>
        <div className="num mt-1 text-[13px] text-muted">@{person.username}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link
            href={`/${locale}/pro/${person.username}`}
            className={`${ADMIN_BUTTON_SECONDARY} w-fit`}
          >
            {t("company.openCard")}
          </Link>
        </div>
      </div>

      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>
          {access.scope === "ALL" ? t("access.scope.ALL") : t("access.scope.SELECTED")}
        </div>
        {docs.length === 0 ? (
          <p className="text-[13px] text-muted">{t("company.emptyDossier")}</p>
        ) : (
          <ul className="space-y-2">
            {docs.map((d) => {
              const expiry = expiryState(d.expiresOn, now);
              return (
                <li key={d.id} className="rounded-[14px] border border-hairline bg-card-alt px-3 py-2.5">
                  <div className="num text-[11px] uppercase tracking-wider text-muted">{rubric(d)}</div>
                  <div className="text-[14px] font-semibold [overflow-wrap:anywhere]">
                    {d.title || rubric(d)}
                  </div>
                  {d.issuer && (
                    <div className="text-[12.5px] text-muted [overflow-wrap:anywhere]">{d.issuer}</div>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
                    {d.issuedOn && (
                      <span className="num">{format.dateTime(d.issuedOn, { dateStyle: "short" })}</span>
                    )}
                    {expiry && (
                      <span
                        className={
                          expiry === "expired"
                            ? "font-semibold text-down"
                            : expiry === "soon"
                              ? "font-semibold text-accent"
                              : ""
                        }
                      >
                        {t(`expiry.${expiry}`, {
                          date: d.expiresOn ? format.dateTime(d.expiresOn, { dateStyle: "short" }) : "",
                        })}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {d.fileName && (
                      <a
                        href={`/api/dossier-doc/${d.id}/${d.fileName}?company=${company.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex min-h-[44px] items-center rounded-[12px] border border-hairline bg-card px-3 text-[13px] transition-colors hover:border-accent/60"
                      >
                        {t("openFile")}
                      </a>
                    )}
                    {d.linkUrl && (
                      <a
                        href={d.linkUrl}
                        target="_blank"
                        rel="noreferrer nofollow"
                        className="flex min-h-[44px] items-center rounded-[12px] border border-hairline bg-card px-3 text-[13px] transition-colors hover:border-accent/60"
                      >
                        {t("checkLink")}
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-[12px] text-muted">{t("company.viewNote")}</p>
      </section>
    </main>
  );
}
