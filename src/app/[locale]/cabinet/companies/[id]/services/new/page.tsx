import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { canEditSection, getViewerCompanyById } from "@/lib/business";
import { readKindTaxRates } from "@/lib/tax/company-tax-read";
import { payCurrencyOf } from "@/lib/products/pay-step";
import { stewardCompanyId } from "@/lib/products/notify";
import { emptyOfferInitial } from "@/lib/products/offer-defaults";
import { offerInitialFromRow } from "@/lib/products/offer-initial";
import { readOfferForCabinet } from "@/lib/products/offers-read";
import { productFormValues } from "@/lib/products/form-values";
import { readRubricTree } from "@/lib/rubrics/read";
import { imageAiEnabled } from "@/lib/products/image-ai";
import { imageUsage } from "@/lib/products/image-jobs";
import { weekSummary } from "@/lib/classes/time-blocks";
import { sessionKind } from "@/lib/products/kinds";
import { specialistDisplayName } from "@/lib/specialists/read";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ServiceComposer, type ComposerKind } from "@/components/product/service-composer";

const COMPOSER_KINDS = ["CLASS", "PASS", "SERVICE", "BOOKING"] as const;
/** Заголовок и подпись экрана по виду: «Новое занятие», «Новый абонемент», «Новая услуга», «Новая аренда». */
const TITLE_KEY: Record<ComposerKind, { title: string; subtitle: string }> = {
  CLASS: { title: "title", subtitle: "subtitle" },
  PASS: { title: "titlePass", subtitle: "subtitlePass" },
  SERVICE: { title: "titleService", subtitle: "subtitleService" },
  BOOKING: { title: "titleBooking", subtitle: "subtitleBooking" },
};

export const dynamic = "force-dynamic";

/**
 * Новое занятие раздел за разделом (слайс IY). Адрес свой, а не ветка мастера: у
 * занятия другой путь (время занятий, оплата на входе), и общий мастер позиции остаётся
 * для товаров, абонементов и услуг. Возврат в черновик — `?draft=`, как у мастера (DK).
 */
export default async function NewServicePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ draft?: string; kind?: string }>;
}) {
  const { locale, id } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("serviceComposer");
  const { userId, company, permissions, role } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login?next=/${locale}/cabinet/companies/${id}/services/new`);
  if (!company) notFound();
  // Занятие заводит тот, кто ведёт паспорта, цену и расписание: без любого из трёх путь
  // встал бы на середине (правило BI — дверь, которая никуда не ведёт, хуже отказа).
  const draftRow = sp.draft
    ? await prisma.product.findFirst({ where: { id: sp.draft, deletedAt: null, kind: { in: [...COMPOSER_KINDS] } } })
    : null;
  // Абонемент (слайс JD) — второй вид этого экрана. Вид черновика сильнее адреса: у
  // заведённой позиции свой тип, и `?kind=` его не переписывает.
  // Услуга и аренда (слайс JE) — третий и четвёртый виды того же экрана.
  const kind: ComposerKind = draftRow
    ? (draftRow.kind as ComposerKind)
    : (COMPOSER_KINDS as readonly string[]).includes(sp.kind ?? "")
      ? (sp.kind as ComposerKind)
      : "CLASS";
  // Занятие заводит тот, кто ведёт паспорта, цену и расписание; абонементу расписание не
  // нужно — без любого нужного права путь встал бы на середине (правило BI).
  if (
    !canEditSection(permissions, "products") ||
    !canEditSection(permissions, "pricing") ||
    (kind === "CLASS" && !canEditSection(permissions, "classes"))
  ) {
    notFound();
  }
  const listed = company.status === "APPROVED" && !company.suspendedAt;
  const companyBase = `/${locale}/cabinet/companies/${company.id}`;

  const draft = draftRow && stewardCompanyId(draftRow) === company.id ? draftRow : null;

  const [rubricTree, payLink, kindTaxRates, pointsRaw, membersRaw, cabinetOffer, payAtEntryRow, slots, classOffersRaw] =
    await Promise.all([
      readRubricTree(),
      prisma.companyPayLink.findUnique({ where: { companyId: company.id }, select: { hiddenAt: true, unit: true } }),
      readKindTaxRates(company),
      prisma.companyPoint.findMany({
        where: { companyId: company.id, status: "APPROVED", deletedAt: null, suspendedAt: null, type: { not: "ONLINE" } },
        select: { id: true, name: true, city: true },
        orderBy: { createdAt: "asc" },
        take: 50,
      }),
      prisma.companyMember.findMany({
        where: { companyId: company.id },
        select: { userId: true, user: { select: { name: true, firstName: true, lastName: true, username: true } } },
        take: 50,
      }),
      draft ? readOfferForCabinet(company.id, draft.id) : null,
      draft
        ? prisma.productOffer.findUnique({
            where: { companyId_productId: { companyId: company.id, productId: draft.id } },
            select: { payAtEntry: true, sessionMaxSpan: true },
          })
        : null,
      draft
        ? prisma.classSlot.findMany({
            where: { companyId: company.id, productId: draft.id, status: "SCHEDULED", startsAt: { gt: new Date() } },
            select: { startsAt: true, endsAt: true, timezone: true },
            orderBy: { startsAt: "asc" },
            take: 300,
          })
        : [],
      kind === "PASS"
        ? prisma.productOffer.findMany({
            where: { companyId: company.id, product: { kind: "CLASS", deletedAt: null } },
            select: { productId: true, product: { select: { name: true } } },
            orderBy: { createdAt: "asc" },
            take: 50,
          })
        : [],
    ]);
  const imageRemaining = imageAiEnabled() ? (await imageUsage(company.id)).remainingToday : 0;
  const offerBase = cabinetOffer
    ? offerInitialFromRow(cabinetOffer)
    : emptyOfferInitial({
        kind,
        payCurrency: payCurrencyOf(payLink),
        taxPercent: kindTaxRates[kind] ?? null,
      });

  return (
    <main className="mx-auto max-w-[1100px] px-4 py-10 md:px-12">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-6 text-xs text-muted">
        <Link href={`${companyBase}/products`} className="hover:text-foreground">
          {t("crumb")}
        </Link>
        <span className="mx-2">/</span>
        <span>{draft ? draft.name : t(TITLE_KEY[kind].title as never)}</span>
      </nav>
      <header className="mb-6">
        <div className="num mb-2 text-[11px] uppercase tracking-[0.3em] text-muted">{company.displayName}</div>
        <h1 className="text-[26px] font-bold tracking-[-0.03em] sm:text-[32px]">{draft ? draft.name : t(TITLE_KEY[kind].title as never)}</h1>
        <p className="mt-2 text-sm text-muted">{t(TITLE_KEY[kind].subtitle as never)}</p>
      </header>
      {listed ? (
        <ServiceComposer
          kind={kind}
          classOffers={classOffersRaw.map((o) => ({ productId: o.productId, name: o.product.name }))}
          companyId={company.id}
          locale={locale}
          rubricTree={rubricTree}
          points={pointsRaw.map((p) => ({ id: p.id, name: p.name, city: p.city, hours: null }))}
          members={membersRaw.map((m) => ({
            userId: m.userId,
            label: specialistDisplayName(m.user) || (m.user.username ? `@${m.user.username}` : "—"),
          }))}
          pay={{ live: Boolean(payLink && payLink.hiddenAt === null), unit: payCurrencyOf(payLink) ?? payLink?.unit ?? null }}
          isOwner={role === "OWNER"}
          draft={
            draft
              ? { id: draft.id, slug: draft.slug, published: draft.publishedAt !== null, values: productFormValues(draft) }
              : null
          }
          offerBase={offerBase}
          payAtEntry={payAtEntryRow?.payAtEntry ?? true}
          spanMax={payAtEntryRow?.sessionMaxSpan ?? null}
          futureSlots={slots.length}
          week={weekSummary(slots, { mergeTouching: sessionKind(kind) })}
          imageAi={imageAiEnabled() ? { remaining: imageRemaining } : null}
        />
      ) : (
        <p className="rounded-md border border-hairline p-3 text-sm text-muted">{t("notListed")}</p>
      )}
    </main>
  );
}
