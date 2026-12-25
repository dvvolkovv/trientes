import { tileLabelKey } from "@/lib/products/section-kind";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { readTop100 } from "@/lib/snapshot";
import { listSelfListedCards } from "@/lib/coin-card-directory";
import { getViewerCompanyById, canEditSection, canManageMembers, canSeeSection } from "@/lib/business";
import { CompanyProfileForm } from "@/components/business/company-profile-form";
import { readAcquiringTerms } from "@/lib/pay-link/terms-cache";
import { CompanyCard } from "@/components/business/company-card";
import { DeletionRequestsSection } from "@/components/business/deletion-requests-section";
import { DeleteCompanyBlock } from "@/components/business/delete-buttons";
import { KybSection } from "@/components/business/kyb-section";
import { CabinetTile, TILE_GRID } from "@/components/cabinet/cabinet-tile";
import { ADMIN_COLUMN, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { parseChanges } from "@/lib/company-edit";
import { visibleGroups, visibleTiles, GROUP_ICONS, tileBlocker } from "@/lib/cabinet/company-nav";
import { companyNavGate } from "@/lib/cabinet/nav-gate";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { selfWorkSections } from "@/lib/cabinet/self-work";
import { isExpertCompany } from "@/lib/products/attestation";
import { visibleDashCards } from "@/lib/dashboard/cards";
import { NOT_DELETED, LIVE_POINT } from "@/lib/soft-delete";
import { CompanyDocsSection } from "@/components/business/company-docs-section";
import { AttentionBlock } from "@/components/business/attention-block";
import { companyAttention } from "@/lib/cabinet/company-attention";
import { launchFacts } from "@/lib/modules/launch-read";
import { launchSteps, launchProgress, launchPending } from "@/lib/modules/launch";
import { mapPresence } from "@/lib/cabinet/map-presence";
import { PublicFieldsForm } from "@/components/business/public-fields-form";
import { TaxRegimeForm } from "@/components/business/tax-regime-form";
import { readCountryTaxView } from "@/lib/tax/company-tax-read";
import { countryLabelStored } from "@/lib/country-label";
import { parsePublicFields } from "@/lib/company-public-fields";
import { parseWeekHours } from "@/lib/opening-hours";
import { industry as industryOf } from "@/lib/industries";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { LeaveCompanyButton } from "@/components/cabinet/leave-company";
import { readPersonContracts } from "@/lib/employment/read";
import { canLeaveByButton } from "@/lib/employment/rules";
import { contractDay } from "@/lib/employment/day";
import { buildCompanyCard } from "@/lib/company-card/view";
import { AdBanner } from "@/components/company-card/ad-banner";
import { PayLinkCardBlock } from "@/components/business/pay-link-card-block";
import { DirArrow } from "@/components/dir-arrow";

export const dynamic = "force-dynamic";

/**
 * Страница предприятия в кабинете (слайс BM): карточка «только чтение» плюс три
 * плитки групп. Прежде здесь лежала всегда открытая форма из четырнадцати полей и
 * лента из восьми ссылок-пилюль — владелец назвал это «очень тяжёлым».
 *
 * Правка открывается по `?edit=1`, документы проверки — по `?kyb=1`: своих адресов
 * им не заводим, это состояния одной страницы, и возврат должен быть один.
 */
export default async function CompanyManagementPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ edit?: string; kyb?: string }>;
}) {
  const { locale, id } = await params;
  const { edit: editParam, kyb: kybParam } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("business");
  // Подпись плитки сводки читается из её же области: одна вещь двумя словами — та же
  // болезнь, что «Сообщения клиентов» против «Сообщения покупателей» в BQ.
  const td = await getTranslations("cabinetDashboard");
  const tModules = await getTranslations("business.modules");
  const tLaunch = await getTranslations("business.launch");
  // Свой договор и состояние ухода (слайс HK): строки лежат в своих областях, второй
  // копии тех же слов не заводим (болезнь BQ).
  const tc = await getTranslations("cabinet.companies");
  const tEmployment = await getTranslations("employment");
  const { userId, company, role, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  const editable = canEditSection(permissions, "card");
  const isOwner = canManageMembers(role);
  const base = `/${locale}/cabinet/companies/${company.id}`;

  const pending = await prisma.companyRevision.findFirst({
    where: { companyId: company.id, status: "PENDING" },
    orderBy: { createdAt: "desc" },
  });
  const pendingChanges = pending ? parseChanges(pending.changes) : [];

  // Что в предприятии ждёт человека (слайс BV): непрочитанное покупателей — тому,
  // у кого есть право на переписку, непрочитанное комплайнса — заявителю дела.
  const attention = await companyAttention(company.id, { userId, permissions });

  const editing = editParam === "1" && editable;
  const kybOpen = kybParam === "1" && isOwner;

  const officeHours = parseWeekHours(company.hours);

  // Трудовые договоры самого смотрящего с этим предприятием (слайс HK): по ним решается,
  // можно ли уйти кнопкой, и в них же дверь к заявлению об увольнении.
  const myContracts = await readPersonContracts(company.id, userId);
  const liveContract = myContracts.find((c) => c.state === "ACTIVE" || c.state === "SENT")?.state ?? null;

  // Приём платежей читается только владельцу: сотруднику этого блока не видно вовсе.
  const payLink = isOwner
    ? await prisma.companyPayLink.findUnique({
        where: { companyId: company.id },
        select: { merchantName: true, hiddenAt: true },
      })
    : null;

  // Монеты эквайринга для формы (ТЗ от 29.11.2026, § 1). Факт подключения приёма
  // платежей не секрет — кнопка «Оплатить» публична, — поэтому читается любому
  // редактору карточки, а не только владельцу. Спрашиваем только в правке: на
  // странице карточки этот список не нужен.
  const acquiringCoins =
    editing &&
    (await prisma.companyPayLink.count({ where: { companyId: company.id, hiddenAt: null } })) > 0
      ? ((await readAcquiringTerms())?.terms.coins.map((c) => c.symbol) ?? [])
      : [];

  // Баннер глазами посетителя. Предприятие ещё не на витрине — карточки нет, и
  // предпросмотра тоже: показывать то, чего никто снаружи не видит, значит обещать.
  const publicCard = editing ? null : await buildCompanyCard({ companyId: company.id, locale });

  // Плитка эксперта (слайс FD) видна только предприятию с живым признаком; своя работа
  // (слайс FI) открывает плитку расписания назначенному инструктору без права на раздел.
  const { gate, modules } = await companyNavGate({ company, permissions, isOwner, userId });
  // Сколько разделов выключено модулями: без этого числа владелец не узнает, что касса
  // или отчёты ждут включения, — исчезнувшая плитка читается как поломка (правило BG).
  const offModulesCount = MODULE_KEYS.filter(
    (k) => k !== "core" && !modules.modules.includes(k),
  ).length;
  // Полоса запуска (слайс GT). Считается только владельцу: мастер показывает состояние
  // проверки и приёма оплаты, а это владельческое (как `/modules` GS и `/payments` CP).
  const launch = isOwner && !editing ? launchSteps(await launchFacts(company)) : null;
  const launchLeft = launch ? launch.filter((s) => !s.optional && s.state === "todo").length : 0;
  const groups = visibleGroups(gate);
  const dashCards = visibleDashCards(permissions);
  const counts = groups.length > 0 ? await countsFor(company.id, canSeeSection(permissions, "sales")) : null;

  // Публичные документы и умолчание точного адреса (слайс BU). Умолчание зависит
  // от того, есть ли у предприятия физические точки: у онлайн-предприятия адрес
  // часто домашний.
  // Монеты для выбора нужны только на экране правки: на карточке их не выбирают,
  // а каталог — сотня строк, и читать его при каждом показе карточки незачем.
  const [coinOpts, cardOpts] = editing
    ? await Promise.all([readTop100(), listSelfListedCards(200)])
    : [[], []];

  const [docs, presencePoints] = await Promise.all([
    editable
      ? prisma.companyDocument.findMany({
          where: { companyId: company.id, adId: null },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        })
      : Promise.resolve([]),
    // Одна выборка на два вопроса: стоит ли предприятие на карте (починка CT) и
    // есть ли у него физические точки — от второго зависит умолчание точного адреса.
    prisma.companyPoint.findMany({
      where: { companyId: company.id, ...LIVE_POINT },
      select: { type: true, status: true, suspendedAt: true },
      take: 200,
    }),
  ]);
  const physicalPoints = presencePoints.filter(
    (p) => p.type !== "ONLINE" && p.status === "APPROVED" && !p.suspendedAt,
  ).length;
  // Карточка заполнена, а булавки нет — и кабинет об этом молчал (живой случай
  // Sangita 28 ноября). Подсказку видит только тот, кто вправе заводить точки:
  // звать в закрытую дверь нельзя (правило BV про колокольчик).
  const presence = canSeeSection(permissions, "points")
    ? mapPresence({ status: company.status, suspendedAt: company.suspendedAt, points: presencePoints })
    : null;

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-8`}>
      <CabinetBackButton locale={locale} />
      {company.suspendedAt && (
        // Снятое предприятие не видно на витрине, и владелец должен узнать об
        // этом здесь, а не по пропавшим точкам.
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-4">
          <div className="mb-1 text-xs uppercase tracking-wider text-red-400">{t("suspended.title")}</div>
          <div className="text-sm text-red-300">{company.suspendReason ?? t("suspended.noReason")}</div>
          <div className="mt-1 text-xs text-muted">{t("suspended.hint")}</div>
        </div>
      )}
      {company.status === "REJECTED" && company.rejectionReason && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-4">
          <div className="mb-1 text-xs uppercase tracking-wider text-red-400">{t("rejectionReasonLabel")}</div>
          <div className="text-sm text-red-300">{company.rejectionReason}</div>
        </div>
      )}

      <AttentionBlock locale={locale} companyId={company.id} attention={attention} />

      {/* Дверь к мастеру запуска (слайс GT). Стоит, пока есть шаг, который ждёт владельца;
          закрыты все — блок исчезает, а адрес остаётся живым (ссылка в ряду с модулями).
          Пустая строка «запуск завершён» каждый раз приучила бы не читать шапку (AA). */}
      {launch && launchPending(launch) ? (
        <Link
          href={`${base}/start`}
          className="block rounded-md border border-accent/30 bg-accent/10 p-4 transition-colors hover:border-accent/60"
        >
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <span className="text-xs uppercase tracking-wider text-accent">{tLaunch("heading")}</span>
            <span className="num text-[13px] text-muted">
              {tLaunch("progress", launchProgress(launch))}
            </span>
          </div>
          <div className="text-sm font-semibold">{tLaunch("open")}</div>
          <div className="mt-0.5 text-[12px] text-muted">
            {tLaunch("openHint", { count: launchLeft })}
          </div>
        </Link>
      ) : null}

      {presence && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-4">
          <div className="mb-1 text-xs uppercase tracking-wider text-amber-400">
            {t("mapPresence.title")}
          </div>
          <div className="text-sm text-amber-200">{t(`mapPresence.${presence}`)}</div>
          {presence === "none" && canEditSection(permissions, "points") && (
            <Link
              href={`${base}/points#add-point`}
              className="mt-3 inline-flex h-11 items-center rounded-md border border-amber-500/40 px-4 text-sm font-semibold text-amber-100"
            >
              {t("mapPresence.cta")}
            </Link>
          )}
        </div>
      )}

      {editing ? (
        <section className="space-y-4">
          <h1 className="text-[24px] font-bold tracking-[-0.03em]">{t("editCard")}</h1>
          <CompanyProfileForm
            companyId={company.id}
            moderated={company.status === "APPROVED"}
            backHref={base}
            initialHours={officeHours}
            initialTimezone={company.timezone}
            initialAcceptsCrypto={company.acceptsCrypto}
            initialPaymentMethods={company.paymentMethods}
            acquiringCoins={acquiringCoins}
            initial={{
              legalName: company.legalName, displayName: company.displayName,
              description: company.description ?? "", website: company.website ?? "",
              logoUrl: company.logoUrl ?? "", address: company.address ?? "",
              phone: company.phone ?? "", email: company.email ?? "", country: company.country ?? "",
              countryCode: company.countryCode ?? "", city: company.city ?? "",
              street: company.street ?? "", houseNumber: company.houseNumber ?? "",
              postalCode: company.postalCode ?? "",
              category: company.category ?? "",
              returnPolicy: company.returnPolicy ?? "",
              returnDays: company.returnDays === null ? "" : String(company.returnDays),
              industry: company.industry ?? "",
              industryCustom: company.industryCustom ?? "",
              logoShape: company.logoShape ?? "",
              logoFit: company.logoFit ?? "",
              registrationNumber: company.registrationNumber ?? "",
              taxNumber: company.taxNumber ?? "",
            }}
          />
        </section>
      ) : (
        <>
          {/* Предпросмотр баннера (слайс BZ): владелец видел его только на витрине, а
              своё предприятие он открывает отсюда. Карточка собирается той же
              функцией, что и витрина, — вторая сборка уже однажды разошлась (BX). */}
          {publicCard && publicCard.ads.length > 0 ? (
            <section className="space-y-2">
              <AdBanner ads={publicCard.ads} />
              <p className="px-1 text-[11.5px] text-muted">{t("bannerPreview")}</p>
            </section>
          ) : null}

          <CompanyCard
            locale={locale}
            editable={editable}
            isOwner={isOwner}
            pendingChanges={pendingChanges}
            editHref={`${base}?edit=1`}
            kybHref={`${base}?kyb=1`}
            company={{
              id: company.id,
              displayName: company.displayName,
              status: company.status,
              kybStatus: company.kybStatus,
              kybRejectionReason: company.kybRejectionReason,
              logoUrl: company.logoUrl,
              logoShape: company.logoShape,
              logoFit: company.logoFit,
              hours: officeHours,
              timezone: company.timezone,
              legalName: company.legalName,
              registrationNumber: company.registrationNumber,
              taxNumber: company.taxNumber,
              description: company.description,
              website: company.website,
              phone: company.phone,
              email: company.email,
              country: countryLabelStored(locale, company.countryCode, company.country),
              city: company.city,
              street: company.street,
              houseNumber: company.houseNumber,
              postalCode: company.postalCode,
              // Вид заведения — словами, а не ключом реестра: карточку читает человек.
              category: company.category ? t(`category.${company.category}`) : null,
              // Отрасль — словами, как и вид: ключ реестра читает код, а не человек.
              industry: industryOf(company.industry) ? t(`industryKind.${company.industry}`) : null,
              industryCustom: company.industryCustom,
              returnPolicy: company.returnPolicy,
              returnDays: company.returnDays === null ? null : String(company.returnDays),
            }}
          />

          {/* Приём платежей (слайс CP, § 1). Только владельцу и прямо на карточке:
              человек, пришедший «подключить оплату», не должен искать его в группе. */}
          {isOwner ? (
            <PayLinkCardBlock
              locale={locale}
              companyId={company.id}
              linked={payLink ? { merchantName: payLink.merchantName, hidden: payLink.hiddenAt !== null } : null}
            />
          ) : null}

          {editable ? (
            <>
              <CompanyDocsSection
                companyId={company.id}
                canEdit={editable}
                docs={docs.map((d) => ({
                  id: d.id,
                  kind: d.kind,
                  kindCustom: d.kindCustom,
                  title: d.title,
                  url: d.url,
                  linkUrl: d.linkUrl,
                  published: d.publishedAt !== null,
                }))}
              />
              {/* Виды деятельности и модули (слайс GS). Ссылкой, а не формой: набор
                  правит только владелец, а карточку — носитель `card: EDIT`, и форма,
                  которую действие всё равно отвергнет, была бы обманкой (правило BI). */}
              {isOwner ? (
                <div className="space-y-1">
                  <Link href={`/${locale}/cabinet/companies/${company.id}/modules`} className={ADMIN_BUTTON_SECONDARY}>
                    {tModules("open")}
                  </Link>
                  {offModulesCount > 0 ? (
                    <p className="text-[12px] text-muted">{tModules("offCount", { count: offModulesCount })}</p>
                  ) : null}
                  <Link href={`${base}/start`} className={ADMIN_BUTTON_SECONDARY}>
                    {tLaunch("title")}
                  </Link>
                </div>
              ) : null}
              <PublicFieldsForm
                companyId={company.id}
                initial={parsePublicFields(company.publicFields, { hasPhysicalPoints: physicalPoints > 0 })}
              />
              {/* Налоговый режим (слайс DR): он сильнее ставки позиции, поэтому стоит
                  в карточке предприятия, а не в каждом предложении. */}
              <TaxRegimeForm
                companyId={company.id}
                initial={company.taxRegime}
                countryCode={company.countryCode}
                taxNumber={company.taxNumber}
                country={await readCountryTaxView(company.countryCode, company.activities)}
              />
            </>
          ) : null}

          {kybOpen ? (
            <section className="space-y-3">
              <Link href={base} className="text-[12px] text-muted underline">
                <DirArrow back /> {t("backToCard")}
              </Link>
              <KybSection
                companyId={company.id}
                status={company.kybStatus}
                documents={company.kybDocuments}
                rejectionReason={company.kybRejectionReason}
                canManage={isOwner}
              />
            </section>
          ) : null}

          {/* Сводка рабочего дня (слайс CM). Своя страница, а не блок здесь: хаб — это
              паспорт предприятия, а сводку открывают каждое утро и кладут в закладку.
              Число на плитке дешёвое — чеки за сутки; всю сводку ради одной плитки
              считать незачем (§ 9 спеки). */}
          {dashCards.length > 0 ? (
            <section className="space-y-3">
              <h2 className="text-[13px] uppercase tracking-[0.2em] text-muted">{t("dashboard.heading")}</h2>
              <div className={TILE_GRID}>
                <CabinetTile
                  href={`${base}/dashboard`}
                  icon="trend"
                  label={td("title")}
                  value={counts?.todaySales ?? null}
                  hint={dashCards.map((card) => t(`dashboard.part.${card.key}`)).join(" · ")}
                />
              </div>
            </section>
          ) : null}

          {groups.length > 0 && counts ? (
            <section className="space-y-3">
              <h2 className="text-[13px] uppercase tracking-[0.2em] text-muted">{t("groups.heading")}</h2>
              <div className={TILE_GRID}>
                {groups.map((group) => {
                  const tiles = visibleTiles(group, gate);
                  return (
                    <CabinetTile
                      key={group}
                      href={`${base}/g/${group}`}
                      icon={GROUP_ICONS[group]}
                      label={t(`groups.${group}`)}
                      value={null}
                      hint={tiles.map((tile) => t(tileLabelKey(tile.key, company.activities))).join(" · ")}
                      badge={group === "showcase" && counts.pendingPoints > 0
                        ? t("tileBadge.moderation", { count: counts.pendingPoints })
                        : null}
                    />
                  );
                })}
              </div>
            </section>
          ) : null}

          <DeletionRequestsSection companyId={company.id} viewerId={userId} viewerRole={role} />

          {isOwner ? (
            <DeleteCompanyBlock
              companyId={company.id}
              displayName={company.displayName}
              canDeleteOutright={role === "OWNER"}
            />
          ) : null}

          {/* Свой трудовой договор (слайс HK): человек должен видеть документ, по
              которому он здесь работает, и свою дверь к заявлению об увольнении. */}
          {myContracts.length > 0 ? (
            <section className="mt-8">
              <h2 className="text-[15px] font-semibold mb-2">{tc("myContract")}</h2>
              <ul className="grid gap-2">
                {myContracts.map((c) => (
                  <li key={c.id} className="text-[13px]">
                    <Link href={`/${locale}/cabinet/contracts/${c.id}`} className="underline hover:text-accent">
                      {tc("contractState", {
                        number: c.number,
                        state: tEmployment(`state.${c.state}` as "state.ACTIVE"),
                      })}
                    </Link>
                    {c.lastDay ? (
                      <span className="text-muted"> · {tEmployment("lastDay", { date: contractDay(locale, c.lastDay) })}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* Уход из команды (слайс DD). Владельцу кнопки нет: единственного
              владельца действие всё равно не выпустит, а кнопка-обманка хуже
              её отсутствия (правило BI). Договорному сотруднику кнопки нет тоже:
              уйти одним нажатием значило бы обойти срок предупреждения — вместо
              неё строка со словами и ссылка на договор (слайс HK). */}
          {role && role !== "OWNER" ? (
            canLeaveByButton(liveContract) ? (
              <LeaveCompanyButton
                companyId={company.id}
                companyName={company.displayName}
                locale={locale}
              />
            ) : (
              <p className="mt-6 text-[12.5px] text-muted">{tc("leaveBlockedByContract")}</p>
            )
          ) : null}
        </>
      )}
    </main>
  );
}

async function countsFor(companyId: string, seeSales: boolean) {
  // Число на плитке сводки — чеки за сутки, и только тому, у кого есть право на
  // кассу: выручка и её чеки — сведения раздела, а не хаба (правило CM, § 3).
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const [pendingPoints, todaySales] = await Promise.all([
    prisma.companyPoint.count({ where: { companyId, status: "PENDING", ...NOT_DELETED } }),
    seeSales
      ? prisma.sale.count({ where: { companyId, status: "COMPLETED", createdAt: { gte: since } } })
      : Promise.resolve(null),
  ]);
  return { pendingPoints, todaySales };
}
