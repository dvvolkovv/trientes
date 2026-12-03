import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { DossierForm } from "@/components/specialist/dossier-form";
import { DossierRequests } from "@/components/specialist/dossier-requests";
import { readOwnAccesses, readOwnDocs, readViewLog } from "@/lib/specialists/dossier-read";

export const dynamic = "force-dynamic";

/**
 * Закрытое досье — уровень 2 доверия (слайс DF, ТЗ § «Закрытое досье и уровни
 * доверия»).
 *
 * Свой раздел, а не часть профиля специалиста: на том экране живёт то, что
 * **видят все** (профессии, зона, график), а здесь — то, чего не видит никто,
 * пока человек сам не откроет. Смешать их на одной странице значило бы, что
 * диплом лежит рядом с публичным рассказом о себе.
 */
export default async function CabinetDossierPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/dossier");
  const t = await getTranslations("dossier");
  const tc = await getTranslations();
  const format = await getFormatter();

  const docs = await readOwnDocs(user.id);
  const [accesses, log] = await Promise.all([readOwnAccesses(user.id, docs.length), readViewLog(user.id)]);

  const rubric = (d: { kind: string; kindCustom: string | null; title: string | null }) =>
    d.title || (d.kind === "other" && d.kindCustom ? d.kindCustom : t(`kind.${d.kind}`));

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={tc("cabinet.kicker")}
      title={t("title")}
      backLabel={tc("cabinet.hub.back")}
    >
      <p className="mb-4 text-[13px] text-muted">{t("intro")}</p>

      <section className={`${CARD_PANEL} mb-4`}>
        <div className={CARD_HEADING}>{t("docsHeading")}</div>
        <DossierForm
          docs={docs.map((d) => ({
            id: d.id,
            kind: d.kind,
            kindCustom: d.kindCustom,
            title: d.title,
            fileName: d.fileName,
            filename: d.filename,
            linkUrl: d.linkUrl,
            issuer: d.issuer,
            issuedOn: d.issuedOn ? d.issuedOn.toISOString() : null,
            expiresOn: d.expiresOn ? d.expiresOn.toISOString() : null,
          }))}
        />
        {/* Проверять дипломы мы не берёмся и говорим это прямо: платформа
            показывает то, что приложил человек, а «проверен» ставит
            предприятие отметкой уровня 3 (DD). */}
        <p className="mt-3 text-[12px] text-muted">{t("privacyNote")}</p>
      </section>

      <section className={`${CARD_PANEL} mb-4`}>
        <div className={CARD_HEADING}>{t("requestsHeading")}</div>
        <DossierRequests
          locale={locale}
          rows={accesses.map((a) => ({
            id: a.id,
            status: a.status,
            scope: a.scope,
            blocked: a.blocked,
            note: a.note,
            requestedAt: a.requestedAt.toISOString(),
            decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
            documentIds: a.documentIds,
            openDocs: a.openDocs,
            company: a.company,
            requestedBy: a.requestedBy,
          }))}
          docs={docs.map((d) => ({ id: d.id, kind: d.kind, label: rubric(d) }))}
        />
      </section>

      {/* «Кто и когда смотрел досье» — прямое требование ТЗ. */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("log.heading")}</div>
        {log.length === 0 ? (
          <p className="text-[13px] text-muted">{t("log.none")}</p>
        ) : (
          <ul className="space-y-2">
            {log.map((row) => (
              <li key={row.id} className="text-[13px] [overflow-wrap:anywhere]">
                <span className="font-semibold">{row.companyName}</span>
                {row.viewerName ? ` · ${row.viewerName}` : ""}
                <div className="text-[12.5px] text-muted">
                  {row.docKind
                    ? t("log.doc", { doc: row.docTitle || t(`kind.${row.docKind}`) })
                    : t("log.opened")}
                  {" · "}
                  <span className="num">
                    {format.dateTime(row.lastAt, { dateStyle: "short", timeStyle: "short" })}
                  </span>
                  {row.count > 1 ? ` · ${t("log.times", { count: row.count })}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[12px] text-muted">{t("log.note")}</p>
      </section>
    </CabinetSectionShell>
  );
}
