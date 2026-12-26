import { notFound } from "next/navigation";
import { caseNotBefore } from "@/lib/cases/not-before";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { mySubjectLevel, requireSubject } from "@/lib/authz/guard";
import { caseConflict } from "@/lib/authz/conflict";
import { countOtherApprovers } from "@/lib/cases/approvers";
import { auth } from "@/auth";
import { AdminNav } from "@/components/admin/nav";
import { CaseSection } from "@/components/admin/case-section";
import { CaseJournal } from "@/components/admin/case-journal";
import { CaseClaim } from "@/components/admin/case-claim";
import { CaseTimer } from "@/components/admin/case-timer";
import { CaseChecklist, type ChecklistItem } from "@/components/admin/case-checklist";
import { CaseDocuments, type CaseDocumentItem } from "@/components/admin/case-documents";
import { CaseDecision } from "@/components/admin/case-decision";
import { CaseReports } from "@/components/admin/case-reports";
import { CaseAd } from "@/components/admin/case-ad";
import { readConsumerBody, readReturnById } from "@/lib/returns/read";
import { CaseDomainClaim } from "@/components/admin/case-domain-claim";
import { CaseMediaClaim } from "@/components/admin/case-media-claim";
import { buildCompanyCard, type CardAd } from "@/lib/company-card/view";
import { adDiff, readPendingPayload } from "@/lib/ads/moderation";
import { CaseThread } from "@/components/cases/case-thread";
import { CaseComposer } from "@/components/cases/case-composer";
import { CaseReadMarker } from "@/components/cases/case-read-marker";
import { loadSubject } from "@/lib/cases/subject";
import { parseAttachments } from "@/lib/cases/attachments";
import { TEMPLATE_KEYS, unreadCount } from "@/lib/cases/messages";
import { checklistFor, checklistProgress } from "@/lib/cases/checklists";
import { approvalBlockers, approveNeedsReason, isSoleSignOff, needsSecondSignature } from "@/lib/cases/approval";
import { syncCaseDocuments } from "@/lib/cases/documents";
import { pickLocale } from "@/lib/locales";
import { queueOfSubject } from "@/lib/cases/queues";
import { slaState } from "@/lib/cases/sla";
import { formatHandled } from "@/lib/cases/time";
import { isOpen } from "@/lib/cases/types";
import { ADMIN_BUTTON_SECONDARY, ADMIN_COLUMN, SLA_DOT } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

export default async function AdminCasePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("admin");
  // Причина возврата — выбор покупателя, и своего, третьего написания у платформы
  // быть не должно (болезнь BQ, разбор FD): берём ярлыки продавца.
  const tReturn = await getTranslations("cabinetReturns");
  // Темы обращений живут в своей области, а не внутри `admin`: их читает и кабинет
  // человека. Без отдельного переводчика `t("support.topic.…")` искал бы
  // `admin.support.topic.…` и печатал ключ на экране (болезнь DG, DJ, BF — поймано
  // живым прогоном GY).
  const tTopic = await getTranslations("support.topic");

  const c = await prisma.complianceCase.findUnique({
    where: { id },
    include: {
      assignee: { select: { id: true, name: true, username: true } },
      reviewer: { select: { id: true, name: true, username: true } },
      approver: { select: { id: true, name: true, username: true } },
      applicant: { select: { name: true, username: true, email: true, preferredLocale: true } },
      checks: { include: { checkedBy: { select: { name: true, username: true } } } },
      messages: {
        orderBy: { createdAt: "asc" },
        include: { author: { select: { name: true, username: true } } },
      },
      events: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { actor: { select: { name: true, username: true } } },
      },
    },
  });
  if (!c) notFound();
  if (!(await requireSubject(c.subjectType, "VIEW")).ok) notFound();

  const session = await auth();
  const meId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const mine = !!meId && c.assigneeId === meId;

  // Кнопки рисуются по уровню: смотрящий не должен видеть «взять дело», а
  // ведущий — «одобрить». Серверная проверка остаётся на месте: скрытая кнопка
  // не защита.
  const level = await mySubjectLevel(c.subjectType);
  const canHandle = level === "HANDLE" || level === "APPROVE";
  const canDecide = level === "APPROVE";
  const conflict = meId
    ? await caseConflict({
        caseId: c.id,
        subjectType: c.subjectType,
        subjectId: c.subjectId,
        applicantUserId: c.applicantUserId,
        userId: meId,
      })
    : null;
  const mayWork = canHandle && !conflict;

  // Документы собираются из уже существующих источников (анкета KYB и вложения
  // заявителя), а не загружаются в деле заново.
  await syncCaseDocuments({ caseId: c.id, subjectType: c.subjectType, subjectId: c.subjectId });
  const documents = await prisma.caseDocument.findMany({
    where: { caseId: c.id },
    orderBy: { createdAt: "asc" },
  });

  const subject = await loadSubject(c.subjectType, c.subjectId);

  // Жалобы читаются только у своего типа дела: остальным это лишний запрос.
  const reports =
    c.subjectType === "POINT_REPORT"
      ? await prisma.pointReport.findMany({
          where: { pointId: c.subjectId },
          orderBy: { createdAt: "desc" },
          take: 100,
          include: { reporter: { select: { name: true, username: true } } },
        })
      : c.subjectType === "PRODUCT_REPORT"
        ? await prisma.productReport.findMany({
            where: { productId: c.subjectId },
            orderBy: { createdAt: "desc" },
            take: 100,
            include: { reporter: { select: { name: true, username: true } } },
          })
        : [];
  // Письмо с домена: доказательство, письма и цели заявки (слайс CI).
  const claim =
    c.subjectType === "DOMAIN_CLAIM"
      ? await prisma.domainClaim.findUnique({
          where: { id: c.subjectId },
          include: {
            emails: { orderBy: { receivedAt: "asc" }, take: 50 },
            targets: { orderBy: { createdAt: "asc" } },
          },
        })
      : null;

  // Адреса паспортов среди целей заявки: страница паспорта живёт по `slug`, а в
  // цели лежит id. Один запрос на дело, а не на строку (слайс FC).
  const claimProductSlugs = new Map<string, string>();
  if (claim !== null) {
    const ids = claim.targets.filter((t) => t.subjectKind === "PRODUCT").map((t) => t.subjectId);
    if (ids.length > 0) {
      const rows = await prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, slug: true },
      });
      for (const row of rows) claimProductSlugs.set(row.id, row.slug);
    }
  }

  // Обращение в поддержку: слова человека целиком (слайс GY). В разделе «Заявка»
  // стоит только заголовок — читать обращение по восьмидесяти знакам нельзя.
  const ticket =
    c.subjectType === "SUPPORT"
      ? await prisma.supportTicket.findUnique({
          where: { id: c.subjectId },
          select: {
            topic: true,
            body: true,
            locale: true,
            createdAt: true,
            company: { select: { displayName: true } },
          },
        })
      : null;

  // Спор о возврате: заявка покупателя со словами, фото и ответом продавца (слайс HN).
  // Доказательства посредник обязан посмотреть — это пункт его листа проверок.
  const dispute =
    c.subjectType === "RETURN_DISPUTE" ? await readReturnById(c.subjectId) : null;
  const disputeConsumer = dispute ? await readConsumerBody(dispute.companyId) : null;

  // Жалоба правообладателя: сам материал, довод и где он стоял (слайс EK).
  const mediaClaim =
    c.subjectType === "MEDIA_CLAIM"
      ? await prisma.mediaClaim.findUnique({
          where: { id: c.subjectId },
          include: {
            asset: {
              select: {
                surface: true,
                consentVersion: true,
                uploader: { select: { name: true, username: true } },
              },
            },
          },
        })
      : null;

  const now = new Date();
  const s = slaState({
    now,
    dueAt: c.dueAt,
    slaSeconds: c.slaSeconds,
    clockStoppedAt: c.clockStoppedAt,
  });
  const d = Math.floor(s.remainingSeconds / 86400);
  const h = Math.floor((s.remainingSeconds % 86400) / 3600);
  const queueKey = queueOfSubject(c.subjectType)?.key ?? "companies";

  const unread = unreadCount(
    c.messages.map((m) => ({
      side: m.side,
      readByStaffAt: m.readByStaffAt,
      readByApplicantAt: m.readByApplicantAt,
    })),
    "STAFF",
  );

  // --- Лист проверок -------------------------------------------------------
  const checkByKey = new Map(c.checks.map((row) => [row.key, row]));
  const checklist: ChecklistItem[] = checklistFor(c.subjectType).map((def) => {
    const row = checkByKey.get(def.key);
    return {
      key: def.key,
      label: t(`case.checks.${def.key}`),
      required: def.required,
      state: row?.state ?? "TODO",
      note: row?.note ?? null,
      checkedByName: row?.checkedBy?.name ?? row?.checkedBy?.username ?? null,
    };
  });
  const progress = checklistProgress(
    c.subjectType,
    c.checks.map((row) => ({ key: row.key, state: row.state })),
  );

  // --- Документы -----------------------------------------------------------
  const docItems: CaseDocumentItem[] = documents.map((doc) => ({
    id: doc.id,
    kindLabel: t(`case.docs.kinds.${doc.kind}`),
    label: doc.label ?? t(`case.docs.kinds.${doc.kind}`),
    url: doc.url,
    verdict: doc.verdict,
    note: doc.verdictNote,
  }));
  const resubmitDocs = documents.filter((doc) => doc.verdict === "RESUBMIT").length;
  const judgedDocs = documents.filter((doc) => doc.verdict !== "PENDING").length;

  // --- Подписи -------------------------------------------------------------
  const otherApproversCount = await countOtherApprovers(
    c.subjectType,
    c.reviewedById ?? meId ?? "",
  );
  const gate = {
    requiredPending: progress.requiredPending,
    resubmitDocs,
    reviewedById: c.reviewedById,
    meId: meId ?? "",
    otherApproversCount,
    // То же правило, что в самом действии: экран без него погасил бы кнопку там,
    // где действие её принимает (слайс GY).
    singleSignOff: !needsSecondSignature(c.subjectType),
    // Смена кошелька не одобряется раньше суток на отмену (слайс IZ).
    notBefore: await caseNotBefore(c.subjectType, c.subjectId),
  };
  const approveBlocks = approvalBlockers(gate);
  const reviewBlocks = [
    ...(progress.requiredPending > 0 ? ["checks_pending"] : []),
    ...(resubmitDocs > 0 ? ["documents_resubmit"] : []),
  ];

  // Заготовки — на языке кабинета заявителя: читать их будет он.
  const applicantLocale = pickLocale(c.applicant?.preferredLocale);
  const tpl = await getTranslations({ locale: applicantLocale, namespace: "admin.case.templates" });
  const templates = TEMPLATE_KEYS.map((key) => ({
    key,
    label: t(`case.thread.templateLabels.${key}`),
    text: tpl(key),
  }));

  const threadLabels = {
    placeholder: t("case.thread.placeholder"),
    send: t("case.thread.send"),
    needsReply: t("case.thread.needsReply"),
    templates: t("case.thread.templates"),
    attach: t("case.thread.attach"),
    attaching: t("case.thread.attaching"),
    // .raw — потому что {count} подставит клиент, когда файл уже приложен.
    attached: t.raw("case.thread.attached") as string,
    errors: {
      empty: t("case.thread.errors.empty"),
      too_long: t("case.thread.errors.too_long"),
      too_large: t("case.thread.errors.too_large"),
      bad_type: t("case.thread.errors.bad_type"),
      failed: t("case.thread.errors.failed"),
      forbidden: t("case.thread.errors.failed"),
      unauth: t("case.thread.errors.failed"),
      not_found: t("case.thread.errors.failed"),
    },
  };

  const reviewerName = c.reviewer?.name ?? c.reviewer?.username ?? null;
  const approverName = c.approver?.name ?? c.approver?.username ?? null;

  // Журнал получает уже переведённые ключ пункта и состояние: сырой enum в
  // рассказе о работе по делу читать невозможно.
  const journalEntries = c.events.map((e) => {
    const payload = (e.payload ?? {}) as Record<string, unknown>;
    const patched: Record<string, unknown> = { ...payload };
    if (e.kind === "CHECK_SET") {
      if (typeof payload.key === "string") patched.key = t(`case.checks.${payload.key}`);
      if (typeof payload.state === "string") {
        patched.state = t(`case.checklist.state.${payload.state}`);
      }
    }
    if (e.kind === "DOCUMENT_VERDICT" && typeof payload.verdict === "string") {
      patched.verdict = t(`case.docs.verdict.${payload.verdict}`);
    }
    return {
      id: e.id,
      kind: e.kind,
      payload: patched,
      createdAt: e.createdAt,
      actorName: e.actor?.name ?? e.actor?.username ?? null,
    };
  });

  // Материал рекламы (слайс CC). Баннер собирается **той же** сборкой, что витрина
  // (`buildCompanyCard` с предпросмотром), а предложенные правки накладываются
  // сверху: проверяющий обязан смотреть тот ролик и слушать ту запись, которые
  // просят выпустить, а не прежние.
  let adView: { ad: CardAd; diff: ReturnType<typeof adDiff>; revision: boolean } | null = null;
  if (c.subjectType === "COMPANY_AD") {
    const row = await prisma.companyAd.findUnique({
      where: { id: c.subjectId },
      select: {
        id: true, companyId: true, kind: true, title: true, body: true, language: true,
        mediaKind: true, mediaUrl: true, posterUrl: true, slides: true, audioUrl: true, promoCode: true,
        startsAt: true, endsAt: true, eventAt: true, eventEndAt: true,
        placeName: true, placeAddress: true, placeLat: true, placeLon: true,
        placeAcceptedCoinIds: true, placeAcceptedCardIds: true, placePaymentMethods: true,
        action: true, productId: true, pointId: true, actionUrl: true,
        pendingPayload: true,
      },
    });
    if (row) {
      const card = await buildCompanyCard({
        companyId: row.companyId,
        locale,
        previewAdId: row.id,
      });
      const live = card?.ads.find((a) => a.id === row.id) ?? null;
      const proposed = readPendingPayload(row.pendingPayload);
      if (live) {
        const shown: CardAd = proposed
          ? {
              ...live,
              kind: proposed.kind,
              title: proposed.title,
              body: proposed.body,
              language: proposed.language,
              mediaKind: proposed.mediaKind,
              mediaUrl: proposed.mediaUrl,
              posterUrl: proposed.posterUrl,
              // Кадры тоже предложенные: проверяющий смотрит тот баннер, который
              // просят выпустить (слайс CE).
              slides: proposed.slides,
              audioUrl: proposed.audioUrl,
              promoCode: proposed.promoCode,
              endsAt: proposed.endsAt ? proposed.endsAt.toISOString() : null,
              eventAt: proposed.eventAt ? proposed.eventAt.toISOString() : null,
              eventEndAt: proposed.eventEndAt ? proposed.eventEndAt.toISOString() : null,
            }
          : live;
        adView = {
          ad: shown,
          diff: proposed ? adDiff(row, proposed as unknown as Record<string, unknown>) : [],
          revision: proposed !== null,
        };
      }
    }
  }

  // Номер раздела считается, а не вписан руками: раздел «Жалобы» появляется
  // только у дел по жалобам, и вписанные номера разъехались бы.
  // У дела по жалобе «одобрить» значит «подтвердить жалобу»: подписи кнопок
  // свои, иначе это читается как «одобрить точку».
  const decisionLabels =
    c.subjectType === "POINT_REPORT"
      ? {
          approve: t("case.decision.pointReport.approve"),
          reject: t("case.decision.pointReport.reject"),
        }
      : c.subjectType === "PRODUCT_REPORT"
        ? {
            approve: t("case.decision.productReport.approve"),
            reject: t("case.decision.productReport.reject"),
          }
        : c.subjectType === "PRODUCT_CLAIM"
          ? {
              approve: t("case.decision.productClaim.approve"),
              reject: t("case.decision.productClaim.reject"),
            }
          : c.subjectType === "COMPANY_AD"
            ? {
                // «Одобрить» значит «выпустить материал в карусель», а у ждущей
                // правки — «применить правку»; безымянное «одобрить» читалось бы
                // как «одобрить предприятие».
                approve: t("case.decision.companyAd.approve"),
                reject: t("case.decision.companyAd.reject"),
              }
          : c.subjectType === "COMPANY_REVISION"
            ? {
                // «Одобрить» тут значит «применить изменения к карточке», а не
                // «одобрить предприятие»: оно уже на витрине.
                approve: t("case.decision.companyRevision.approve"),
                reject: t("case.decision.companyRevision.reject"),
              }
          : c.subjectType === "MEDIA_CLAIM"
            ? {
                // «Одобрить» значит «жалоба правообладателя подтверждена, материал
                // остаётся скрытым»; безымянное «одобрить» читалось бы как «одобрить
                // материал» (слайс EK).
                approve: t("case.decision.mediaClaim.approve"),
                reject: t("case.decision.mediaClaim.reject"),
              }
          : c.subjectType === "SUPPORT"
            ? {
                // У обращения нет «одобрения»: оно либо решено, либо закрыто без
                // решения (слайс GY).
                approve: t("case.decision.support.approve"),
                reject: t("case.decision.support.reject"),
              }
          : c.subjectType === "RETURN_DISPUTE"
            ? {
                // «Одобрить» значит «возврат подтверждён, чек отменяется»; «отклонить» —
                // «отказ продавца оставлен в силе». Безымянное «одобрить» читалось бы как
                // «одобрить продажу» (прецедент AQ, слайс HN).
                approve: t("case.decision.dispute.approve"),
                reject: t("case.decision.dispute.reject"),
              }
          : c.subjectType === "PAYOUT_CHANGE"
            ? {
                // «Одобрить» значит «подключить новый кошелёк» — сказано словами (AQ).
                approve: t("case.decision.payout.approve"),
                reject: t("case.decision.payout.reject"),
              }
          : c.subjectType === "AML_SIGNAL"
            ? {
                // «Одобрить» значит «риск подтверждён»; безымянное «одобрить» читалось бы
                // как «одобрить платежи» (прецедент AQ, слайс IV).
                approve: t("case.decision.aml.approve"),
                reject: t("case.decision.aml.reject"),
              }
            : { approve: t("case.decision.approve"), reject: t("case.decision.reject") };

  let sectionNo = 0;
  const nextNo = () => String(++sectionNo);

  return (
    <div className={ADMIN_COLUMN}>
      <AdminNav locale={locale} active="inbox" />
      {mine ? <CaseTimer caseId={c.id} /> : null}

      <header className="mb-5 text-center">
        <div className="num mb-2 text-[10px] uppercase tracking-[0.3em] text-muted">
          {t(`queues.names.${queueKey}`)}
        </div>
        {/* Заголовок бывает длинной строкой без пробелов — имя файла в жалобе
            правообладателя (слайс EK). Перенос по знакам, а не прокрутка вбок. */}
        <h1 className="mb-2 break-words text-[22px] font-bold leading-tight tracking-[-0.02em]">
          {c.title}
        </h1>
        <div className="flex flex-wrap justify-center gap-1.5">
          <span className="rounded-full bg-card-alt px-2 py-1 text-[10px] font-semibold text-muted-strong">
            {t(`case.status.${c.status}`)}
          </span>
          <span className="rounded-full bg-card-alt px-2 py-1 text-[10px] font-semibold text-muted-strong">
            {t(`case.risk.${c.risk}`)}
          </span>
        </div>
      </header>

      <div className="mb-4 grid grid-cols-2 gap-2.5">
        <div className="rounded-[14px] border border-hairline bg-card p-3">
          <div className="mb-1 text-[9.5px] uppercase tracking-[0.18em] text-muted">
            {t("case.due")}
          </div>
          <div className="flex items-center gap-2 text-[13px] font-semibold">
            <span className={`block h-1.5 w-1.5 rounded-full ${SLA_DOT[s.state]}`} />
            {s.state === "late" ? t("queues.late") : t("queues.left", { d, h })}
          </div>
        </div>
        <div className="rounded-[14px] border border-hairline bg-card p-3">
          <div className="mb-1 text-[9.5px] uppercase tracking-[0.18em] text-muted">
            {t("case.handled")}
          </div>
          <div className="text-[13px] font-semibold">{formatHandled(c.handledSeconds, { h: t("case.handledUnits.h"), m: t("case.handledUnits.m") })}</div>
        </div>
      </div>

      {mayWork ? (
      <div className="mb-4">
        <CaseClaim
          caseId={c.id}
          mine={mine}
          taken={!!c.assigneeId}
          claimLabel={t("case.claim")}
          releaseLabel={t("case.release")}
          takenLabel={t("case.takenBy", {
            name: c.assignee?.name ?? c.assignee?.username ?? "—",
          })}
        />
      </div>
      ) : (
        <p className="mb-4 text-[12px] text-muted">
          {conflict ? t("case.access.conflict") : t("case.access.readOnly")}
        </p>
      )}

      {subject?.href && (c.subjectType === "PRODUCT_CLAIM" || c.subjectType === "PRODUCT_REPORT") ? (
        <div className="mb-4">
          <a href={subject.href} className={ADMIN_BUTTON_SECONDARY} target="_blank" rel="noopener noreferrer">
            {t("products.openPassport")}
          </a>
        </div>
      ) : null}

      {c.subjectType === "COMPANY" || c.subjectType === "KYB" ? (
        <div className="mb-4">
          <a
            href={`/${locale}/admin/companies/${c.subjectId}`}
            className={ADMIN_BUTTON_SECONDARY}
          >
            {t("company.openSupervision")}
          </a>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 pb-10">
        <CaseSection
          n={nextNo()}
          title={t("case.sections.form")}
          summary={t("case.sections.formSummary", { count: subject?.fields.length ?? 0 })}
        >
          {subject ? (
            <dl className="flex flex-col">
              {subject.fields.map((f) => (
                <div
                  key={f.label}
                  className="flex justify-between gap-3 border-b border-hairline py-2 last:border-b-0"
                >
                  <dt className="shrink-0 text-[11px] uppercase tracking-wider text-muted">{f.label}</dt>
                  {/* Значение бывает длинной строкой без пробелов — путь файла в жалобе
                      правообладателя (слайс EK) растягивал страницу на 92 px (замер на
                      390 px). Перенос по знакам, а не прокрутка вбок. */}
                  <dd className="min-w-0 break-all text-end text-[12.5px]">{f.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-[12px] text-muted">{t("case.sections.subjectGone")}</p>
          )}
        </CaseSection>

        <CaseSection
          n={nextNo()}
          title={t("case.sections.applicant")}
          summary={c.applicant?.email ?? "—"}
        >
          <div className="text-[12.5px]">
            {c.applicant?.name ?? c.applicant?.username ?? "—"}
            <div className="text-[11px] text-muted">{c.applicant?.email ?? "—"}</div>
          </div>
        </CaseSection>

        {adView ? (
          <CaseSection
            n={nextNo()}
            title={t("case.ad.title")}
            summary={adView.revision ? t("case.ad.revisionSummary", { count: adView.diff.length }) : t("case.ad.publishSummary")}
            open
          >
            <CaseAd ad={adView.ad} diff={adView.diff} revision={adView.revision} />
          </CaseSection>
        ) : null}

        {ticket ? (
          <CaseSection
            n={nextNo()}
            title={t("case.support.title")}
            summary={tTopic(ticket.topic)}
            open
          >
            <div className="flex flex-col gap-2 text-[12.5px] leading-snug">
              <p className="whitespace-pre-wrap break-words">{ticket.body}</p>
              <p className="text-[11px] text-muted">
                {t("case.support.locale")}: <span className="num">{ticket.locale}</span>
                {ticket.company ? ` · ${t("case.support.company")}: ${ticket.company.displayName}` : ""}
              </p>
              <p className="text-[11px] leading-snug text-muted">{t("case.support.hint")}</p>
              <p className="text-[11px] leading-snug text-muted">{t("case.support.singleSignOff")}</p>
            </div>
          </CaseSection>
        ) : null}

        {dispute ? (
          <CaseSection
            n={nextNo()}
            title={t("case.dispute.title")}
            summary={t(`case.dispute.state.${dispute.state}`)}
            open
          >
            <div className="flex flex-col gap-2 text-[12.5px] leading-snug">
              <p>
                {t("case.dispute.receipt")}: <span className="num">#{dispute.saleNumber}</span> ·{" "}
                <span className="num">{dispute.total}</span> {dispute.currency} · {dispute.payment}
              </p>
              <p>
                {t("case.dispute.reason")}: {tReturn(`reason.${dispute.reason}`)}
              </p>
              {dispute.comment ? (
                <p className="whitespace-pre-wrap break-words">{dispute.comment}</p>
              ) : null}
              {dispute.photos.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {dispute.photos.map((p) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={p.url} src={p.url} alt="" className="h-28 w-28 rounded-[12px] object-cover" />
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-muted">{t("case.dispute.noPhotos")}</p>
              )}
              <p className="text-[11px] text-muted">
                {t("case.dispute.sellerAnswer")}:{" "}
                {dispute.decision ? t(`case.dispute.decisionValue.${dispute.decision}`) : t("case.dispute.silent")}
              </p>
              {dispute.decisionNote ? (
                <p className="whitespace-pre-wrap break-words rounded-[12px] bg-card-alt p-2">
                  {dispute.decisionNote}
                </p>
              ) : null}
              <p className="text-[11px] leading-snug text-muted">{t("case.dispute.hint")}</p>
              {disputeConsumer ? (
                <p className="whitespace-pre-wrap text-[11px] leading-snug text-muted">
                  {t("case.dispute.consumerBody", { country: disputeConsumer.country })}:{" "}
                  {disputeConsumer.body}
                </p>
              ) : null}
            </div>
          </CaseSection>
        ) : null}

        {mediaClaim ? (
          <CaseSection
            n={nextNo()}
            title={t("case.media.title")}
            summary={t("case.media.summary", { basis: t(`case.media.basis.${mediaClaim.basis}`) })}
            open
          >
            <CaseMediaClaim
              claim={{
                id: mediaClaim.id,
                path: mediaClaim.path,
                basis: mediaClaim.basis,
                status: mediaClaim.status,
                claimantName: mediaClaim.claimantName,
                claimantEmail: mediaClaim.claimantEmail,
                claimantOrg: mediaClaim.claimantOrg,
                statement: mediaClaim.statement,
                signature: mediaClaim.signature,
                createdAt: mediaClaim.createdAt.toISOString(),
                surface: mediaClaim.asset?.surface ?? null,
                uploader:
                  mediaClaim.asset?.uploader?.name ?? mediaClaim.asset?.uploader?.username ?? null,
                consentVersion: mediaClaim.asset?.consentVersion ?? null,
                refs: Array.isArray(mediaClaim.removed)
                  ? (mediaClaim.removed as { kind: string; id: string }[]).map((r) => ({
                      kind: String(r.kind),
                      id: String(r.id),
                    }))
                  : [],
                hasFile: mediaClaim.quarantinePath !== null,
              }}
            />
          </CaseSection>
        ) : null}

        {claim ? (
          <CaseSection
            n={nextNo()}
            title={t("case.domainClaim.title")}
            summary={t("case.domainClaim.summary", {
              domain: claim.provedDomain,
              count: claim.targets.length,
            })}
            open
          >
            <CaseDomainClaim
              claimId={claim.id}
              domain={claim.provedDomain}
              proofKind={claim.proofKind}
              matchKind={claim.matchKind}
              fromAddress={claim.fromAddress}
              fromName={claim.fromName}
              status={claim.status}
              needsEngineering={claim.needsEngineeringAt !== null}
              canHandle={mayWork}
              canDecide={canDecide}
              emails={claim.emails.map((mail) => ({
                id: mail.id,
                side: mail.side,
                subject: mail.subject,
                bodyText: mail.bodyText,
                fromAddress: mail.fromAddress,
                receivedAt: mail.receivedAt.toISOString(),
                authRaw: mail.authRaw,
              }))}
              targets={claim.targets.map((target) => ({
                id: target.id,
                kind: target.subjectKind,
                name: target.subjectName,
                domain: target.subjectDomain,
                href:
                  target.subjectKind === "COIN_CARD"
                    ? `/${locale}/admin/coin-cards`
                    : target.subjectKind === "PRODUCT"
                      // Паспорт открывается своей страницей: проверяющий решает про
                      // конкретную вещь, а не про каталог (слайс FC).
                      ? `/${locale}/product/${claimProductSlugs.get(target.subjectId) ?? target.subjectId}`
                      : `/${locale}/fintech`,
                selected: target.selected,
                owned: target.owned,
              }))}
            />
          </CaseSection>
        ) : null}

        {(c.subjectType === "POINT_REPORT" || c.subjectType === "PRODUCT_REPORT") && (
          <CaseSection
            n={nextNo()}
            title={t("case.reports.title")}
            summary={t("case.reports.summary", { count: reports.length })}
            open
          >
            <CaseReports
              emptyLabel={t("case.reports.empty")}
              items={reports.map((r) => ({
                id: r.id,
                reasonLabel: t(`case.reports.reason.${r.reason}`),
                comment: r.comment,
                who: r.reporter?.name ?? r.reporter?.username ?? t("case.reports.anonymous"),
                createdAt: r.createdAt,
              }))}
            />
          </CaseSection>
        )}

        <CaseSection
          n={nextNo()}
          title={t("case.checklist.title")}
          summary={
            progress.requiredPending > 0
              ? `${t("case.checklist.summary", { answered: progress.answered, total: progress.total })} · ${t("case.checklist.requiredLeft", { count: progress.requiredPending })}`
              : `${t("case.checklist.summary", { answered: progress.answered, total: progress.total })} · ${t("case.checklist.allAnswered")}`
          }
          open={isOpen(c.status)}
        >
          <CaseChecklist
            caseId={c.id}
            readOnly={!mayWork}
            items={checklist}
            labels={{
              required: t("case.checklist.required"),
              hint: t("case.checklist.hint"),
              state: {
                TODO: t("case.checklist.state.TODO"),
                OK: t("case.checklist.state.OK"),
                FAIL: t("case.checklist.state.FAIL"),
                NA: t("case.checklist.state.NA"),
              },
              set: {
                OK: t("case.checklist.set.OK"),
                FAIL: t("case.checklist.set.FAIL"),
                NA: t("case.checklist.set.NA"),
              },
              notePlaceholder: t("case.checklist.notePlaceholder"),
              errors: {
                note_required: t("case.checklist.errors.note_required"),
                unknown_check: t("case.checklist.errors.unknown_check"),
                case_closed: t("case.checklist.errors.case_closed"),
                failed: t("case.checklist.errors.failed"),
                unauth: t("case.checklist.errors.failed"),
                no_access: t("case.checklist.errors.failed"),
                not_found: t("case.checklist.errors.failed"),
              },
            }}
          />
        </CaseSection>

        <CaseSection
          n={nextNo()}
          title={t("case.docs.title")}
          summary={t("case.docs.summary", { judged: judgedDocs, total: documents.length })}
        >
          <CaseDocuments
            docs={docItems}
            emptyLabel={t("case.docs.empty")}
            labels={{
              verdict: {
                PENDING: t("case.docs.verdict.PENDING"),
                ACCEPTED: t("case.docs.verdict.ACCEPTED"),
                REJECTED: t("case.docs.verdict.REJECTED"),
                RESUBMIT: t("case.docs.verdict.RESUBMIT"),
              },
              set: {
                ACCEPTED: t("case.docs.set.ACCEPTED"),
                REJECTED: t("case.docs.set.REJECTED"),
                RESUBMIT: t("case.docs.set.RESUBMIT"),
              },
              notePlaceholder: t("case.docs.notePlaceholder"),
              open: t("case.docs.open"),
              errors: {
                note_required: t("case.docs.errors.note_required"),
                failed: t("case.docs.errors.failed"),
                unauth: t("case.docs.errors.failed"),
                no_access: t("case.docs.errors.failed"),
                not_found: t("case.docs.errors.failed"),
              },
            }}
          />
        </CaseSection>

        <CaseSection
          n={nextNo()}
          title={t("case.thread.title")}
          summary={
            unread > 0
              ? t("case.thread.unreadSummary", { count: c.messages.length, unread })
              : t("case.thread.summary", { count: c.messages.length })
          }
          open
        >
          {unread > 0 ? <CaseReadMarker caseId={c.id} /> : null}
          <CaseThread
            caseId={c.id}
            locale={locale}
            mySide="STAFF"
            messages={c.messages.map((m) => ({
              id: m.id,
              side: m.side,
              body: m.body,
              attachments: parseAttachments(m.attachments),
              createdAt: m.createdAt,
              authorName: m.author?.name ?? m.author?.username ?? null,
            }))}
            staffLabel={t("case.thread.staff")}
            applicantLabel={t("case.thread.applicant")}
            emptyLabel={t("case.thread.empty")}
          />
          {!c.applicantUserId ? (
            <p className="mt-3 text-[12px] text-muted">{t("case.thread.noApplicant")}</p>
          ) : mayWork ? (
            <CaseComposer caseId={c.id} side="STAFF" templates={templates} labels={threadLabels} />
          ) : (
            <p className="mt-3 text-[12px] text-muted">
              {conflict ? t("case.access.conflict") : t("case.access.readOnly")}
            </p>
          )}
        </CaseSection>

        <CaseSection
          n={nextNo()}
          title={t("case.decision.title")}
          summary={
            c.decision
              ? t("case.decision.summaryDecided", { decision: t(`case.status.${c.decision}`) })
              : !isOpen(c.status)
                ? // Закрыто без решения: объект решили вне дела. Писать тут
                  // «ждём вторую подпись» было бы неправдой.
                  t("case.decision.summaryClosed")
                : c.reviewedById
                  ? // У дела, которому второй подписи не нужно (обращение в
                    // поддержку, GY), «ждём второй пары глаз» — подпись-ложь
                    // (правило AI): закрывать его вправе тот же человек.
                    needsSecondSignature(c.subjectType)
                    ? t("case.decision.summaryReviewed")
                    : t("case.decision.summaryReviewedSingle")
                  : t("case.decision.summary")
          }
          open={isOpen(c.status)}
        >
          {isOpen(c.status) && mayWork ? (
            <CaseDecision
              caseId={c.id}
              reviewedByName={reviewerName}
              approveBlockers={approveBlocks}
              reviewBlockers={reviewBlocks}
              wouldBeSole={isSoleSignOff(gate)}
              canDecide={canDecide}
              approveNeedsReason={approveNeedsReason(c.subjectType)}
              labels={{
                review: t("case.decision.review"),
                reviewedBy: t.raw("case.decision.reviewedBy") as string,
                approve: decisionLabels.approve,
                reject: decisionLabels.reject,
                reasonPlaceholder: t("case.decision.reasonPlaceholder"),
                reasonBoth: t("case.decision.reasonBoth"),
                soleHint: t("case.decision.soleHint"),
                rejectHint: t("case.decision.rejectHint"),
                closedWithoutDecision: t("case.decision.closedWithoutDecision"),
                noDecideRight: t("case.decision.noDecideRight"),
                blockers: {
                  checks_pending: t("case.decision.blockers.checks_pending"),
                  documents_resubmit: t("case.decision.blockers.documents_resubmit"),
                  not_reviewed: t("case.decision.blockers.not_reviewed"),
                  same_person: t("case.decision.blockers.same_person"),
                  cooling_off: t("case.decision.blockers.cooling_off"),
                },
                // Словарь берётся целиком из переводов, а не перечисляется руками:
                // забытый код решения показывался бы как «не удалось сохранить», и
                // проверяющий нажимал бы кнопку снова (дефект, который AS уже чинил
                // однажды, и живой прогон EK нашёл его снова у `reason_required`).
                errors: {
                  ...(t.raw("case.decision.errors") as Record<string, string>),
                  unauth: t("case.decision.errors.failed"),
                  no_access: t("case.decision.errors.failed"),
                  forbidden: t("case.decision.errors.failed"),
                },
              }}
            />
          ) : (
            <div className="flex flex-col gap-1.5 text-[12.5px]">
              {reviewerName ? (
                <div className="text-muted">{t("case.decision.reviewedBy", { name: reviewerName })}</div>
              ) : null}
              {approverName ? (
                <div className="text-muted">{t("case.decision.approvedBy", { name: approverName })}</div>
              ) : null}
              {c.soleSignOff ? <div className="text-[#e2a33c]">{t("case.decision.sole")}</div> : null}
              {c.decisionReason ? <p className="leading-snug">{c.decisionReason}</p> : null}
            </div>
          )}
        </CaseSection>

        <CaseSection
          n={nextNo()}
          title={t("case.sections.journal")}
          summary={t("case.sections.journalSummary", { count: c.events.length })}
        >
          <CaseJournal
            locale={locale}
            entries={journalEntries}
            tr={(key, paramsForKey) => t(key, paramsForKey)}
          />
        </CaseSection>
      </div>
    </div>
  );
}
