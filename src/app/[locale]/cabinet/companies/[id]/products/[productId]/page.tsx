import { attrOptionLabel, attrUnitLabel } from "@/lib/products/attr-label";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canSeeSection, canEditSection } from "@/lib/business";
import { readKindTaxRates, readRateHint, readRateHints } from "@/lib/tax/company-tax-read";
import { payCurrencyOf, payStepApplies } from "@/lib/products/pay-step";
import { companyModules } from "@/lib/modules/company";
import { prisma } from "@/lib/prisma";
import { editKind } from "@/lib/products/rules";
import { stewardCompanyId } from "@/lib/products/notify";
import { passportMembership } from "@/lib/products/editor-company";
import { canInviteMembers } from "@/lib/products/members";
import { readProductInvites, readProductMembers } from "@/lib/products/member-read";
import { readLiveApprovers } from "@/lib/products/approval-read";
import { supplyChannelActor } from "@/lib/supply/passport";
import { buyerGrounds } from "@/lib/supply/passport-read";
import { insightsActor } from "@/lib/products/insights";
import { MembersManager } from "@/components/product/members-manager";
import { MemberSelfBlock } from "@/components/product/member-self";
import { AccessManager } from "@/components/product/access-manager";
import { ExportControlForm } from "@/components/product/export-control-form";
import { readExportBlock, readOfferScope } from "@/lib/export-control/read";
import { needsSellerLicense } from "@/lib/products/restrictions";
import { hasLicenseDoc } from "@/lib/products/license-hold";
import { AccessSelfBlock } from "@/components/product/access-self";
import { WholesaleManager } from "@/components/product/wholesale-manager";
import { WholesaleSelf } from "@/components/product/wholesale-self";
import { readBuyerPrice, readBuyerRequests, readProductRequests, readWholesaleRows } from "@/lib/products/wholesale-read";
import type { RequestView } from "@/lib/products/wholesale-read";
import type { RequestCard } from "@/components/product/price-request-card";
import { sellerAccessActor } from "@/lib/products/seller-access";
import { readAccessQueue, readDealers, readSellerAccess } from "@/lib/products/seller-access-read";
import { readProductHistory, readPendingRevisions } from "@/lib/products/read";
import { readPolicyRows } from "@/lib/policies/read";
import { policyForOffer } from "@/lib/policies/resolve";
import { emptyOfferInitial } from "@/lib/products/offer-defaults";
import { ProductForm } from "@/components/product/product-form";
import { ProductWizard, type WizardTarget } from "@/components/product/wizard";
import { imageAiEnabled } from "@/lib/products/image-ai";
import { imageUsage } from "@/lib/products/image-jobs";
import { readWarehouses } from "@/lib/warehouse/read";
import { VISIBLE_PRODUCT, firstPhotoUrl } from "@/lib/products/read";
import { emptyProduct, productFormValues, type ProductFormValues } from "@/lib/products/form-values";
import { readRubricTree } from "@/lib/rubrics/read";
import { ProductHistory } from "@/components/product/history";
import { RevisionsInbox } from "@/components/product/revisions-inbox";
import { OfferForm } from "@/components/offers/offer-form";
import { SaleManager } from "@/components/offers/sale-manager";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { readLiveSale, readSaleLimits } from "@/lib/promos/offer-sale-read";
import { CountryTermsManager } from "@/components/offers/country-terms-manager";
import { ComplianceBlock } from "@/components/product/compliance-block";
import { complianceForOffer } from "@/lib/country/read";
import { LifecycleTools } from "@/components/product/lifecycle-tools";
import { AttestationTools } from "@/components/product/attestation-tools";
import { readProductAttestations, liveCount } from "@/lib/products/attestation-read";
import { RecallSellerNotice } from "@/components/product/recall-seller-notice";
import { canSellerClearHold } from "@/lib/products/lifecycle";
import { readOwnLots, readRecalledLots } from "@/lib/products/recall-read";
import { readOfferForCabinet, readOfferCountryTerms } from "@/lib/products/offers-read";
import { readStockByProduct, readShelfOutOptions } from "@/lib/warehouse/read";
import { ShelfOutForm } from "@/components/warehouse/shelf-out-form";
import { readCompanyRates } from "@/lib/loyalty/read";
import { effectiveCashback } from "@/lib/loyalty/rates";
import { productLadder, ladderProgress } from "@/lib/products/ladder";
import { countsPieces, unitsForKind } from "@/lib/products/kinds";
import { ProductLadder } from "@/components/cabinet/product-ladder";
import { StageStrip } from "@/components/cabinet/stage-strip";
import { stageStrip } from "@/lib/products/stage-strip";
import { cardTabHref, pickCardTab, visibleCardTabs, type ProductCardTabFlags } from "@/lib/products/card-tabs";
import { readProductStageFacts } from "@/lib/products/stages-read";
import { ProductAudioStudio } from "@/components/product/audio-studio";
import { readAudioState } from "@/lib/products/audio-read";
import { readStoredCheck } from "@/lib/products/ai-check-run";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TAB, ADMIN_TAB_STRIP, adminChoiceLook } from "@/lib/admin-ui";
import { VariantsManager, VariantValuesForm, type AxisFieldView, type VariantRow } from "@/components/product/variants-manager";
import { CourseStudio } from "@/components/product/course-studio";
import { readCourseGrants, readLessons } from "@/lib/courses/read";
import { isCourseKind } from "@/lib/courses/rules";
import { courseLinkConfigured } from "@/lib/courses/sign";
import { CUSTOM_AXIS, axesOf, parseVariantValues, sortVariants } from "@/lib/products/variants";
import { axisFieldsFor } from "@/lib/products/templates";
import { FORMAT_AXIS, FORMAT_ORDER, offersFormats } from "@/lib/products/formats";
import { readRubricFormats } from "@/lib/rubrics/attach";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Торг для браузера: даты уезжают ISO-строками, а формат ставит сам компонент по языку
 * страницы (находка DD). Маппер один на оба экрана — производителя и продавца.
 */
function requestCard(r: RequestView): RequestCard {
  return {
    id: r.id,
    productName: r.productName,
    buyerName: r.buyerName,
    qty: r.qty,
    countries: r.countries,
    validTo: r.validTo ? r.validTo.toISOString() : null,
    status: r.status,
    lastSide: r.lastSide,
    decisionReason: r.decisionReason,
    hasResult: r.resultRowId !== null,
    rounds: r.rounds.map((round) => ({
      id: round.id,
      side: round.side,
      price: round.price,
      currency: round.currency,
      qty: round.qty,
      validTo: round.validTo ? round.validTo.toISOString() : null,
      note: round.note,
      authorName: round.authorName,
      at: round.createdAt.toISOString(),
    })),
  };
}

/**
 * Заведение (`productId = "new"`) и правка паспорта из кабинета. Одна страница на оба
 * случая: форма одна, и две страницы разошлись бы полями.
 */
export default async function CompanyProductEditor({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string; productId: string }>;
  searchParams: Promise<{ draft?: string; sell?: string; tab?: string }>;
}) {
  const { locale, id, productId } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetProducts");
  const tc = await getTranslations("cabinetCourses.studio");
  const tSale = await getTranslations("cabinetProducts.sale");
  const { userId, company, permissions, pointScope, role } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();

  const creating = productId === "new";
  const product = creating ? null : await prisma.product.findFirst({ where: { id: productId, deletedAt: null } });
  if (!creating && !product) notFound();

  if (!canSeeSection(permissions, "products")) notFound();

  // Заведение идёт мастером в один поток (слайс DK): адрес тот же, на который ведёт
  // кнопка «Добавить» — двух дверей к созданию не держим (правило BW).
  if (creating) {
    if (!canEditSection(permissions, "products")) notFound();
    return (
      <ProductWizardScreen
        locale={locale}
        company={company}
        permissions={permissions}
        pointScope={pointScope}
        draftId={sp.draft ?? null}
        sellId={sp.sell ?? null}
      />
    );
  }

  // Участие в паспорте (слайс ED): подключённое стюардом предприятие правит открытые ему
  // блоки — и видит паспорт, даже если он ещё черновик, потому что звали его помочь.
  const membership = product ? await passportMembership(product.id, company.id) : null;
  // Блоки с живой очередью согласования и число ждущих заявок (слайс EE).
  const approvalBlocks = product ? (await readLiveApprovers(product.id)).blocks : [];
  const approvalPending = product
    ? await prisma.productBlockChange.count({ where: { productId: product.id, status: "PENDING" } })
    : 0;
  // Кто вправе читать аналитику паспорта (слайс EL, ТЗ WPP 12.8): производитель — всех
  // продавцов, продавец — только своё предложение.
  const insightsFor = product
    ? insightsActor(product, {
        companyId: company.id,
        hasOffer: (await prisma.productOffer.count({ where: { productId: product.id, companyId: company.id } })) > 0,
        canSeeProducts: canSeeSection(permissions, "products"),
        canSeePricing: canSeeSection(permissions, "pricing"),
      })
    : null;
  // Вкладка «Закупки» паспорта (слайс EW, ТЗ WPP 15.5 п. 4): её видят **только** стюард
  // паспорта и предприятие с основанием покупать или с заказом по этой позиции.
  const supplyActor = product
    ? await (async () => {
        const grounds = await buyerGrounds({
          productId: product.id,
          companyId: company.id,
          ownerCompanyId: product.ownerCompanyId,
        });
        return supplyChannelActor(product, {
          companyId: company.id,
          canSeeSupply: canSeeSection(permissions, "supply"),
          hasBuyingGround: grounds.hasBuyingGround,
          hasOrders: grounds.hasOrders,
        });
      })()
    : null;
  // Чужой черновик этот экран не показывает вовсе: иначе его имя светилось бы в
  // хлебных крошках, хотя снаружи паспорта нет (слайс DH).
  if (product && product.publishedAt === null && stewardCompanyId(product) !== company.id && !membership) {
    notFound();
  }
  const gate = editKind(
    product ?? {
      ownerCompanyId: null,
      createdByCompanyId: company.id,
      publishedAt: null,
      suspendedAt: null,
      mergedIntoId: null,
      deletedAt: null,
    },
    {
      id: company.id,
      status: company.status,
      suspendedAt: company.suspendedAt,
      deletedAt: company.deletedAt,
      permissions,
    },
    membership,
  );

  // Звать участников вправе только стюард (слайс ED): у опубликованного бесхозного
  // паспорта приглашать некому — там и так правит любое залистованное предприятие.
  const canInvite = Boolean(product) && canInviteMembers(
    product ?? { ownerCompanyId: null, createdByCompanyId: company.id, publishedAt: null },
    company.id,
  );

  // Значения формы собирает один общий модуль: это же делает возврат в черновик
  // мастера ниже, и две сборки разошлись бы на первом же новом поле (урок BX).
  const initial: ProductFormValues = product ? productFormValues(product) : emptyProduct(locale);

  // Живое дерево справочника: архивные направления продавцу не предлагаются, а
  // привязанное архивное остаётся видимым в самой форме (`resolveRubricAttach`).
  const rubricTree = await readRubricTree();

  const [history, revisions, offer, stock, rates] = product
    ? await Promise.all([
        readProductHistory(product.id),
        readPendingRevisions(product.id),
        readOfferForCabinet(company.id, product.id),
        readStockByProduct(company.id, product.id),
        readCompanyRates(company.id),
      ])
    : [[], [], null, null, null];
  // «Выложить на полку» (слайс IP): только тому, кто вправе вести склады всего
  // предприятия. Участок сужает склады по точкам, а оптовый склад точки не имеет —
  // сотруднику участка перемещение с него и так запрещено (`movementScopeAllows`).
  const shelfOut =
    product && canEditSection(permissions, "warehouses") && pointScope.length === 0
      ? await readShelfOutOptions(company.id, product.id)
      : null;

  // Политика, из которой берутся умолчания **нового** предложения (слайс ES). Своя
  // политика паспорта сильнее категории, но только своя: чужой стюард не вправе
  // назначать нам валюту и режим цены.
  const offerPolicy = product
    ? policyForOffer(await readPolicyRows(company.id), company.id, {
        policyId: product.policyId,
        policyPreset: product.policyPreset,
        policyVersion: product.policyVersion,
        category: product.category,
      })
    : null;

  // Записанная ИИ-проверка (слайс DQ): страница её только читает — платный вызов на
  // отрисовку не делаем (правило BH «страницу не рисует сетевой запрос»).
  const storedAi = product ? await readStoredCheck(product, locale) : null;
  // Остаток суточного запаса картинок (слайс GL): считает сервер, в браузере считать
  // нечем — строка «осталось N сегодня» обязана быть правдой.
  const imageRemaining = imageAiEnabled() ? (await imageUsage(company.id)).remainingToday : 0;

  // Занятия этого предприятия — чтобы абонемент можно было сузить до одного из них
  // (слайс DJ, ТЗ 11 «ссылается на паспорт занятия»). Спрашиваем только у абонемента:
  // у прочих типов этот список ничего не значит.
  const classOffers =
    product && product.kind === "PASS"
      ? (
          await prisma.productOffer.findMany({
            where: { companyId: company.id, product: { kind: "CLASS", deletedAt: null } },
            select: { productId: true, product: { select: { name: true } } },
            orderBy: { updatedAt: "desc" },
            take: 100,
          })
        ).map((o) => ({ productId: o.productId, name: o.product.name }))
      : [];

  // Какая ставка действует на самом деле: продавец вписал пусто, а сверху могла стоять
  // ставка категории или «на всё» — не сказать об этом значит дать ему удивиться на
  // странице покупателя.
  const effective =
    product && rates
      ? effectiveCashback({
          offer: offer?.cashbackPercent ?? null,
          category: rates.byCategory[product.category] ?? null,
          company: rates.base,
        })
      : null;

  const owned = product?.ownerCompanyId === company.id;

  // Разрешение производителя на продажу (слайс EF, ТЗ WPP 9.2). Два разных вопроса: кто
  // распоряжается доступом к этому паспорту (режим, дилеры, очередь) и что доступно
  // **нам** как продавцу. Правило одно — `sellerAccessActor`/`sellerAccessDecision`.
  const accessProduct = product
    ? {
        id: product.id,
        slug: product.slug,
        name: product.name,
        ownerCompanyId: product.ownerCompanyId,
        createdByCompanyId: product.createdByCompanyId,
        publishedAt: product.publishedAt,
        sellerAccess: product.sellerAccess,
      }
    : null;
  const accessActor = accessProduct ? sellerAccessActor(accessProduct) === company.id : false;
  const accessView = accessProduct && !accessActor ? await readSellerAccess(accessProduct, company.id) : null;
  const accessQueue = accessProduct && accessActor ? await readAccessQueue(accessProduct.id) : [];
  const dealers = accessActor && accessProduct?.sellerAccess === "AUTHORIZED" ? await readDealers(company.id) : [];
  // Оптовый прайс (слайс EQ, ТЗ WPP 18). У производителя — весь прайс и торги; у
  // продавца — только то, что ему видно: своя действующая цена, цепочка её расчёта и
  // свои торги. Чужих индивидуальных договоров он не видит (так в ТЗ).
  const wholesaleRows = product && accessActor ? await readWholesaleRows(product.id) : [];
  // Подтверждения экспертов (слайс FD, ТЗ WPP 5 и 6). Читаются у стюарда: просить вправе
  // он, и список подписей показывается там же, где просьба.
  const attestations = product ? await readProductAttestations(product.id) : [];
  const wholesaleRequests = product && accessActor ? await readProductRequests(product.id) : [];
  const buyerPrice =
    product && !accessActor && accessProduct
      ? await readBuyerPrice({
          productId: product.id,
          buyerCompanyId: company.id,
          ownerCompanyId: sellerAccessActor(accessProduct) ?? "",
          qty: 1,
          country: company.countryCode ?? null,
        })
      : null;
  const buyerRequests = buyerPrice ? await readBuyerRequests(product!.id, company.id) : [];
  // Кому можно назначить индивидуальный договор: тем, у кого есть основание покупать —
  // предложение, одобренная заявка или место в списке дилеров.
  const wholesaleBuyers =
    product && accessActor
      ? await prisma.company.findMany({
          where: {
            status: "APPROVED",
            deletedAt: null,
            id: { not: company.id },
            OR: [
              { productOffers: { some: { productId: product.id } } },
              { accessRequests: { some: { productId: product.id, status: "APPROVED", revokedAt: null } } },
              { dealerFor: { some: { ownerCompanyId: company.id } } },
            ],
          },
          select: { id: true, displayName: true, legalName: true },
          take: 100,
        })
      : [];
  // Блок экспортного контроля читается только у распоряжающегося: у бесхозного
  // опубликованного паспорта запрещать странам продажу некому (разбор DV и ED).
  const exportBlock = product && accessActor ? await readExportBlock(product.id) : null;
  // Страны и состояние жёсткого фильтра у **своего** предложения: погасшее предложение
  // обязано объяснять себя словами (правило BG).
  const offerScope = product && offer ? await readOfferScope(product.id, company.id) : null;
  // Условия по странам (ТЗ WPP 12.5, слайс EI). Читаются только у своего предложения:
  // без цены страновых уточнений не бывает.
  const countryTerms = product && offer ? await readOfferCountryTerms(company.id, product.id) : [];

  // Акция по предложению (ТЗ WPP 25.1, слайс EU): живая строка, полки для привязки и
  // пределы производителя. Полки сужены участком сотрудника (правило BE) — форма не
  // предлагает того, что действие всё равно отвергнет (правило BI).
  const [liveSale, saleShelvesRaw, saleLimits] = product
    ? await Promise.all([
        readLiveSale(company.id, product.id),
        prisma.warehouse.findMany({
          where: { companyId: company.id, archivedAt: null },
          select: { id: true, name: true, pointId: true, point: { select: { name: true } } },
          orderBy: { name: "asc" },
          take: 60,
        }),
        readSaleLimits(product.id, company.id),
      ])
    : [null, [], { discountMax: null, cashback: { allowed: true, min: null, max: null } }];
  const saleShelves = saleShelvesRaw
    .filter((w) => pointScopeAllows(pointScope, w.pointId))
    .map((w) => ({ id: w.id, name: w.point?.name ? `${w.name} · ${w.point.name}` : w.name }));

  // Соответствие по странам продажи (слайс EP). Считаем по **действующим** условиям
  // страны (EI): продавец мог назвать для неё свой возврат и свою ставку, и считать по
  // базовым значило бы ругать его за то, что он уже сделал.
  // Считаем и **без** предложения: продавец, который только просит разрешение на продажу,
  // обязан видеть, чего не хватает для страны, — дословно ТЗ («когда продавец запрашивает
  // продажу в стране, мастер показывает, каких полей и документов не хватает именно для
  // неё»). Тогда числа берутся от предприятия, а цена — заглушка: она в соответствии не
  // участвует.
  const compliance =
    product
      ? await complianceForOffer({
          product: {
            language: product.language,
            hsCode: product.hsCode,
            originCountry: product.originCountry,
            documents: product.documents,
            warrantyMonths: product.warrantyMonths,
          },
          offer: {
            taxPercent: offer?.taxPercent ? Number(offer.taxPercent) : null,
            returnDays: offer?.returnDays ?? null,
            returnPolicy: offer?.returnPolicy ?? null,
            warrantyMonths: offer?.warrantyMonths ?? null,
            warrantyTerms: offer?.warrantyTerms ?? null,
            price: offer ? Number(offer.price) : 0,
            currency: offer?.currency ?? "EUR",
            sellCountries: offer?.sellCountries ?? [],
            countryTerms,
          },
          company: {
            countryCode: company.countryCode,
            country: company.country,
            taxRegime: company.taxRegime,
            returnDays: company.returnDays,
            returnPolicy: company.returnPolicy,
          },
        })
      : [];
  // Лицензия на ограниченную группу (слайс EH): погасшее предложение обязано объяснять
  // себя словами и вести туда, где бумагу загружают (правило BG).
  const licenseHold =
    product && offer && needsSellerLicense(product.restrictions)
      ? {
          hold: !(await hasLicenseDoc(company.id)),
          docsHref: `/${locale}/cabinet/companies/${company.id}`,
        }
      : null;
  // Продавцу (не стюарду) запреты производителя тоже видны: просить разрешение там, где
  // его не дадут по построению, значило бы поставить обманку (правило BI).
  const publicExport = product && !accessActor ? await readExportBlock(product.id) : exportBlock;

  // Лестница настройки (слайс BM): две дешёвые выборки сверх уже прочитанного —
  // живые акции с этим товаром и правила автозаказа по нему.
  const [promoCount, reorderRules] = product
    ? await Promise.all([
        prisma.merchantPromo.count({
          where: { companyId: company.id, productId: product.id, archivedAt: null },
        }),
        prisma.reorderRule.count({ where: { companyId: company.id, productId: product.id } }),
      ])
    : [0, 0];
  const ladder = product
    ? productLadder({
        passport: {
          name: product.name,
          category: product.category,
          description: product.description ?? "",
          photoCount: Array.isArray(product.photos) ? product.photos.length : 0,
          gtin: product.gtin,
          kind: product.kind,
        },
        offer: offer ? { price: Number(offer.price), unit: offer.unit, active: offer.status === "ACTIVE" } : null,
        stockQty: stock?.byWarehouse.reduce((sum, row) => sum + row.qty, 0) ?? 0,
        cashbackPercent: effective ? effective.percent : null,
        promoCount,
        reorderRules,
      })
    : null;
  const companyBase = `/${locale}/cabinet/companies/${company.id}`;

  // Полоса стадий (слайс IQ): те же факты, что стадия в списке товаров (IP), плюс
  // подключён ли приём платежей. Своих правил «на полке» здесь нет.
  const [stripFacts, payLink] = product
    ? await Promise.all([
        readProductStageFacts(company.id, [product]),
        prisma.companyPayLink.findUnique({ where: { companyId: company.id }, select: { hiddenAt: true, unit: true } }),
      ])
    : [null, null];
  const stripInput = product ? stripFacts?.get(product.id) : undefined;
  // Ставка нового предложения из профиля страны (слайс IT): только однозначная.
  const newOfferTax = product ? ((await readKindTaxRates(company))[product.kind] ?? null) : null;
  const strip = stripInput ? stageStrip({ ...stripInput, payLive: Boolean(payLink && payLink.hiddenAt === null) }) : null;
  const stripHrefs = {
    passport:
      product && product.publishedAt === null && !product.parentId && gate === "direct" && product.createdByCompanyId === company.id
        ? `${companyBase}/products/${product.id}/publish`
        : undefined,
    price: canEditSection(permissions, "pricing") && product ? cardTabHref(`${companyBase}/products/${product.id}`, "offer", "offer") : undefined,
    payment: role === "OWNER" ? `${companyBase}/payments` : undefined,
    warehouse: canEditSection(permissions, "warehouses") ? `${companyBase}/warehouses` : undefined,
    shelf:
      // Форма «выложить на полку» стоит внутри блока цены: без права на цену якорь
      // вёл бы в пустоту, и тогда шаг ведёт в склады.
      shelfOut && shelfOut.sources.length > 0 && shelfOut.shelves.length > 0 && canEditSection(permissions, "pricing") && product
        ? cardTabHref(`${companyBase}/products/${product.id}`, "stock", "stock")
        : canEditSection(permissions, "warehouses")
          ? `${companyBase}/warehouses`
          : undefined,
  };

  // Варианты модели (ТЗ WPP 12.1, слайс DT). Подписи осей — из шаблона, то есть из
  // области `products`: ключ `netWeight` продавцу говорит не больше, чем покупателю.
  const tp = await getTranslations("products");
  const tComp = await getTranslations("compliance");
  // Виды занятия — заповедная ось (слайс DY): её значения называет справочник рубрик, а
  // не продавец, и она стоит первой, потому что из вида следует тип позиции.
  const allowedFormats = product ? await readRubricFormats(product.rubricId) : [];
  const formatAxisField: AxisFieldView[] = offersFormats(allowedFormats)
    ? [
        {
          key: FORMAT_AXIS,
          label: tp("format.axis"),
          type: "select",
          options: FORMAT_ORDER.filter((f) => allowedFormats.includes(f)).map((f) => ({
            value: f,
            label: tp(`format.${f}`),
          })),
        },
      ]
    : [];
  const axisFields: AxisFieldView[] = product
    ? [
        ...formatAxisField,
        ...axisFieldsFor(product.kind, product.category).map((f) => ({
          key: f.key,
          label: tp(`attr.${f.key}`),
          type: f.type,
          unit: f.unit ? attrUnitLabel(tp, f.unit) : undefined,
          options: f.options?.map((o) => ({ value: o, label: attrOptionLabel(tp, f.key, o) })),
        })),
      ]
    : [];
  const axisTitle = (axis: { key: string; label?: string }): string =>
    axis.key === CUSTOM_AXIS ? (axis.label ?? "") : (axisFields.find((f) => f.key === axis.key)?.label ?? axis.key);
  const valuesLabelOf = (values: { key: string; label?: string; value: string }[]): string =>
    values
      .map((v) => {
        const field = axisFields.find((f) => f.key === v.key);
        // У закрытого списка в базе лежит ключ (`onsite`), и печатать его продавцу
        // нельзя — он читает те же слова, что покупатель (правило DG).
        const value = field?.options?.find((o) => o.value === v.value)?.label ?? v.value;
        return `${axisTitle(v)}: ${value}${field?.unit ? ` ${field.unit}` : ""}`;
      })
      .join(" · ");

  const variantRows = product && !product.parentId
    ? await prisma.product.findMany({
        where: { parentId: product.id, deletedAt: null },
        select: { id: true, slug: true, name: true, gtin: true, publishedAt: true, variantValues: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const variantOffers = variantRows.length
    ? await prisma.productOffer.findMany({
        where: { companyId: company.id, productId: { in: variantRows.map((v) => v.id) } },
        select: { productId: true, price: true, currency: true },
      })
    : [];
  const variantPriceOf = new Map(variantOffers.map((o) => [o.productId, `${o.price} ${o.currency}`]));
  const variants: VariantRow[] = sortVariants(
    variantRows.map((v) => ({ ...v, values: parseVariantValues(v.variantValues) })),
  ).map((v) => ({
    id: v.id,
    slug: v.slug,
    name: v.name,
    gtin: v.gtin,
    published: v.publishedAt !== null,
    values: v.values,
    valuesLabel: valuesLabelOf(v.values),
    editHref: `${companyBase}/products/${v.id}`,
    priceLabel: variantPriceOf.get(v.id) ?? null,
  }));
  const ownValues = product ? parseVariantValues(product.variantValues) : [];
  const parentRow = product?.parentId
    ? await prisma.product.findFirst({
        where: { id: product.parentId, deletedAt: null },
        select: { id: true, slug: true, name: true },
      })
    : null;

  // Жизненный цикл (ТЗ 12.3, слайс DV): живой отзыв у паспорта один, и он же объясняет
  // продавцу, почему его цена ушла с витрины.
  const [activeRecall, replacement] = product
    ? await Promise.all([
        prisma.productRecall.findFirst({
          // У варианта строка отзыва лежит у модели — она же держит его предложение.
          where: {
            liftedAt: null,
            productId: product.parentId ? { in: [product.id, product.parentId] } : product.id,
          },
          orderBy: { createdAt: "desc" },
          select: { id: true, mode: true, scope: true, batches: true, reason: true, instruction: true },
        }),
        product.replacedByProductId
          ? prisma.product.findFirst({
              where: { id: product.replacedByProductId, deletedAt: null },
              select: { slug: true, name: true },
            })
          : null,
      ])
    : [null, null];

  // Адресный отзыв (слайс EZ): производителю — свои партии для выбора нажатием, продавцу —
  // те его партии, которые отзыв пометил (их он списывает по инструкции).
  const [ownLots, recalledLots] = product
    ? await Promise.all([
        product.ownerCompanyId === company.id && canEditSection(permissions, "products")
          ? readOwnLots(company.id, [product.id, ...variantRows.map((v) => v.id)])
          : Promise.resolve([]),
        activeRecall ? readRecalledLots(company.id, activeRecall.id) : Promise.resolve([]),
      ])
    : [[], []];

  // Карточка вкладками (слайс IR). Флаги — те же условия, которыми разделы рисуются
  // ниже: вкладка без единого раздела не показывается вовсе (правило BI).
  const offerShown = Boolean(
    product &&
      canEditSection(permissions, "pricing") &&
      (accessView === null || accessView.state === "allow" || offer !== null),
  );
  const stockShown = offerShown && Boolean(product && countsPieces(product.kind));
  const exportShown = Boolean(product && accessActor && canEditSection(permissions, "products"));
  const tabFlags: ProductCardTabFlags = {
    passport: true,
    offer:
      offerShown ||
      Boolean(product && activeRecall && offer) ||
      Boolean(product && accessView && canEditSection(permissions, "pricing")) ||
      Boolean(product && buyerPrice && canSeeSection(permissions, "pricing")) ||
      Boolean(product && accessActor && canSeeSection(permissions, "pricing")),
    stock: stockShown,
    promo: offerShown,
    access: Boolean(product),
    compliance:
      compliance.length > 0 ||
      Boolean(product && product.ownerCompanyId === company.id && canEditSection(permissions, "products")) ||
      (exportShown && Boolean(exportBlock)) ||
      Boolean(product && accessActor && canEditSection(permissions, "products")),
    analytics: Boolean(product && (insightsFor || supplyActor)),
    history: Boolean(product && (history.length > 0 || (owned && revisions.length > 0))),
  };
  const tabs = visibleCardTabs(tabFlags);
  const tab = pickCardTab(sp.tab, tabs);
  const productBase = `${companyBase}/products/${product!.id}`;

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={`/${locale}/cabinet/companies/${company.id}/products`} className="hover:text-foreground">
          {t("title")}
        </Link>
        <span className="mx-2">/</span>
        <span>{product!.name}</span>
      </nav>

      {/* Черновик: пока паспорт не опубликован, его видит только команда — и отсюда он
          уходит в общее облако (слайс DH, ТЗ WPP 9.1). */}
      {product && product.publishedAt === null ? (
        <section className="mb-6 rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-1">{t("draftHeading")}</h2>
          <p className="text-[13px] text-muted mb-3">{t("draftHint")}</p>
          {gate === "direct" && product.createdByCompanyId === company.id ? (
            <div className="flex flex-wrap gap-2">
              {/* Черновик лежит в базе, поэтому «вернуться к нему с любого устройства»
                  (ТЗ 9) — это адрес, а не состояние браузера (слайс DK). */}
              <Link href={`${companyBase}/products/new?draft=${product.id}`} className={ADMIN_BUTTON_SECONDARY}>
                {t("wizard.continue")}
              </Link>
              {/* Вариант своей подписи не требует: он уходит в облако вместе с моделью
                  (слайс DT). Кнопки нет вовсе, а не погашена (правило BI). */}
              {product.parentId ? null : (
                <Link href={`${companyBase}/products/${product.id}/publish`} className={ADMIN_BUTTON}>
                  {t("publish.open")}
                </Link>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {strip ? <StageStrip strip={strip} hrefs={stripHrefs} /> : null}

      {tabs.length > 1 ? (
        <nav className={`${ADMIN_TAB_STRIP} mt-6 -mx-4 md:mx-0`} aria-label={t("cardTabs.label")}>
          {tabs.map((key) => {
            const look = adminChoiceLook(null, key === tab);
            return (
              <Link
                key={key}
                href={cardTabHref(productBase, key)}
                aria-current={key === tab ? "page" : undefined}
                className={`${ADMIN_TAB} ${look.className}`}
                scroll={false}
              >
                {t(`cardTabs.${key}`)}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {tab !== "passport" ? null : gate === "forbidden" ? (
        <p className="text-sm text-muted border border-hairline rounded-md p-3">{t(`error.forbidden`)}</p>
      ) : (
        <ProductForm
          companyId={company.id}
          locale={locale}
          /* Студия картинок (слайс GL). Нет ключа службы — `null`, и кнопок нет вовсе:
             кнопка, за которой ничего не стоит, хуже её отсутствия (правило BI). */
          imageAi={
            imageAiEnabled() && product
              ? { companyId: company.id, productId: product.id, remaining: imageRemaining }
              : null
          }
          rubricTree={rubricTree}
          initial={initial}
          mode="edit"
          willPropose={gate === "revision"}
          memberBlocks={gate === "member" ? (membership?.blocks ?? []) : null}
          published={product ? product.publishedAt !== null : false}
          /* Живые подтверждения экспертов (слайс FD): число приходит из базы, а не
             считается на каждый набранный знак. */
          attestations={liveCount(attestations)}
          aiCheck={
            storedAi
              ? {
                  verdict: storedAi.verdict,
                  findings: storedAi.findings,
                  note: storedAi.note,
                  stale: !storedAi.fresh,
                  checkedAt: storedAi.checkedAt.toISOString(),
                }
              : null
          }
        />
      )}

      {tab === "passport" && ladder ? (
        <div className="mt-8">
          <ProductLadder
            steps={ladder}
            done={ladderProgress(ladder).done}
            total={ladderProgress(ladder).total}
            hrefs={{
              where: `${companyBase}/warehouses`,
              cashback: `${companyBase}/loyalty`,
              promo: `${companyBase}/promos`,
              supply: `${companyBase}/supply`,
            }}
          />
        </div>
      ) : null}

      {/* Аудиоверсия паспорта по главам (ТЗ WPP 5.1, слайс DL). Охраняется правом на
          паспорт, а не на рекламу: это описание вещи, а не обращение к покупателю. */}
      {tab === "passport" && product && gate === "direct" ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("audio.heading")}</h2>
          <ProductAudioStudio
            companyId={company.id}
            productId={product.id}
            language={product.language}
            chapters={(await readAudioState(product.id, product)).map((c) => ({
              chapter: c.chapter,
              text: c.text,
              url: c.row?.url ?? null,
              generated: c.row?.generated ?? true,
              voice: c.row?.voice ?? null,
              stale: c.stale,
              bytes: c.row?.bytes ?? null,
            }))}
          />
        </section>
      ) : null}

      {/* Отзыв партии глазами продавца (слайс DV): цена ушла с витрины не по его паузе, и
          сказать об этом надо там, где он её правит (правило BG — кнопка не гаснет молча). */}
      {tab === "offer" && product && activeRecall && offer ? (
        <RecallSellerNotice
          recallId={activeRecall.id}
          companyId={company.id}
          mode={activeRecall.mode}
          batches={activeRecall.scope === "BATCHES" ? activeRecall.batches : null}
          reason={activeRecall.reason}
          instruction={activeRecall.instruction}
          held={offer.recallHoldAt !== null}
          recalledLots={recalledLots.map((l) => ({ code: l.code, qty: l.qty }))}
          canClear={canSellerClearHold({ mode: activeRecall.mode, liftedAt: null }) && canEditSection(permissions, "pricing")}
        />
      ) : null}

      {/* Свой доступ к чужому паспорту (слайс EF). Стоит **над** ценой: пока разрешения
          нет, форма цены была бы обманкой — действие её всё равно отвергнет (правило BI).
          У отозванного разрешения форма остаётся: продавец правит своё, но на витрине
          этого не видно, и об этом сказано строкой.

          Одобренное **с условиями** разрешение блок тоже показывает: условия — часть
          решения производителя, и после одобрения они пропадали с экрана совсем
          (поймано живым прогоном). */}
      {tab === "offer" && product &&
      accessView &&
      (accessView.state !== "allow" || accessView.request?.conditions) &&
      canEditSection(permissions, "pricing") ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("access.selfHeading")}</h2>
          <AccessSelfBlock
            companyId={company.id}
            productId={product.id}
            state={accessView.state}
            conditions={accessView.request?.conditions ?? null}
            decisionReason={accessView.request?.decisionReason ?? null}
            revokeReason={accessView.request?.revokeReason ?? null}
            priceHint={offer ? String(offer.price) : ""}
            currencyHint={offer?.currency ?? "EUR"}
            unitHint={offer?.unit ?? undefined}
            cashbackHint={offer?.cashbackPercent === null || offer === null ? "" : String(offer.cashbackPercent)}
            countryCode={company.countryCode}
            requiresEndUse={publicExport?.requiresEndUse ?? false}
            bannedCountries={publicExport?.bannedCountries ?? []}
            reviewCountries={publicExport?.reviewCountries ?? []}
          />
        </section>
      ) : null}

      {/* Оптовая цена от производителя (слайс EQ, ТЗ WPP 18, пункт 4: «видит, какая цена и
          почему применена»). Прайс виден продавцу, у которого есть **основание покупать**:
          предложение, одобренная заявка EF или место в списке дилеров — иначе оптовая цена
          была бы открыта каждому, кто нашёл карточку. */}
      {tab === "offer" && product && buyerPrice && canSeeSection(permissions, "pricing") ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("wholesale.selfHeading")}</h2>
          <WholesaleSelf
            companyId={company.id}
            productId={product.id}
            rows={buyerPrice.rows}
            isDealer={buyerPrice.isDealer}
            countries={offerScope?.countries ?? (company.countryCode ? [company.countryCode] : [])}
            rrp={buyerPrice.rrp}
            requests={buyerRequests.map(requestCard)}
            canAsk={canEditSection(permissions, "supply")}
          />
        </section>
      ) : null}

      {/* Предложение охраняется разделом «цена и кэшбэк», а не правом на паспорт:
          маркетолог правит цену, не правя свойств вещи, и наоборот (слайс BE). */}
      {tab === "offer" && product && canEditSection(permissions, "pricing") && (accessView === null || accessView.state === "allow" || offer !== null) ? (
        <section id="offer" className="mt-10 scroll-mt-20 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("offerHeading")}</h2>
          {/* Цена и ставка — свойства продавца, а не паспорта: правятся там же, где товар. */}
          <OfferForm
            companyId={company.id}
            productId={product.id}
            productKind={product.kind}
            classOffers={classOffers}
            taxRegime={company.taxRegime}
            countryCode={company.countryCode}
            rateHint={await readRateHint(company.countryCode)}
            taxSuggested={offer ? null : newOfferTax}
            initial={
              offer
                ? {
              price: offer ? String(offer.price) : "",
              currency: offer?.currency ?? "EUR",
              // Умолчание единицы — из типа позиции: у занятия это место, не штука.
              unit: offer?.unit ?? unitsForKind(product.kind)[0],
              cashbackPercent: offer?.cashbackPercent === null || offer === null ? "" : String(offer.cashbackPercent),
              // Ставка рекомендателю (слайс GI): своя ставка продавца сильнее ставки
              // паспорта, и в форме стоит именно его число.
              referralPercent:
                offer?.referralPercent === null || offer === null ? "" : String(offer.referralPercent),
              taxPercent: offer?.taxPercent === null || offer === null ? "" : String(offer.taxPercent),
              saleRules: offer?.saleRules ?? "",
              shareSalesWithOwner: offer?.shareSalesWithOwner ?? false,
              onlineUrl: offer?.onlineUrl ?? "",
              passVisits: offer?.passVisits === null || offer === null ? "" : String(offer.passVisits),
              passValidDays: offer?.passValidDays === null || offer === null ? "" : String(offer.passValidDays),
              passAppliesToProductId: offer?.passAppliesToProductId ?? "",
              livePlatform: offer?.livePlatform ?? "",
              livePlatformCustom: offer?.livePlatformCustom ?? "",
              liveUrl: offer?.liveUrl ?? "",
              liveOpensMin: offer?.liveOpensMin === null || offer === null ? "" : String(offer.liveOpensMin),
              cancelCutoffHours:
                offer?.cancelCutoffHours === null || offer === null ? "" : String(offer.cancelCutoffHours),
              cancelPolicy: offer?.cancelPolicy ?? "",
              warrantyMonths: offer?.warrantyMonths ? String(offer.warrantyMonths) : "",
              warrantyTerms: offer?.warrantyTerms ?? "",
              returnDays: offer?.returnDays ? String(offer.returnDays) : "",
              returnPolicy: offer?.returnPolicy ?? "",
              providerCancelTerms: offer?.providerCancelTerms ?? "",
              courseAccessDays:
                offer?.courseAccessDays === null || offer === null ? "" : String(offer.courseAccessDays),
              courseDeviceLimit:
                offer?.courseDeviceLimit === null || offer === null ? "" : String(offer.courseDeviceLimit),
              status: offer?.status ?? "ACTIVE",
              exists: Boolean(offer),
              // Страны и каналы продаж (слайс EG, ТЗ WPP 9.3). Пусто у нового
              // предложения — страна предприятия подставляется формой, а в базе
              // пустой список читается как она же.
              sellCountries: offerScope?.inherited ? [] : (offerScope?.countries ?? []),
              sellChannels: offerScope?.channels ?? [],
              // Режим цены (слайс ER): умолчание — фиксированная, как у всех живых
              // предложений до слайса.
              priceMode: offer?.priceMode ?? "FIXED",
              priceTiers: (offer?.priceTiers ?? []).map((tier) => ({
                minQty: String(tier.minQty),
                price: tier.price === null ? "" : String(tier.price),
                discountPercent: tier.discountPercent === null ? "" : String(tier.discountPercent),
              })),
              // Видимость остатка (слайс EX, ТЗ WPP раздел 7). Умолчание — полоса «в
              // наличии / нет», то есть прежнее поведение BC.
              stockVisibility: offer?.stockVisibility ?? "BANDS",
              // Учёт партий (слайс EY): выключен по умолчанию — большинству товаров партии
              // не нужны, и требовать их у каждого прихода означало бы паралич.
              lotTracking: offer?.lotTracking === true,
              stockLowQty: offer?.stockLowQty === null || offer === null ? "" : String(offer.stockLowQty),
              negotiateMinPrice:
                offer?.negotiateMinPrice === null || offer === null ? "" : String(offer.negotiateMinPrice),
              negotiateReplyHours:
                offer?.negotiateReplyHours === null || offer === null ? "" : String(offer.negotiateReplyHours),
              negotiateFromQty:
                offer?.negotiateFromQty === null || offer === null ? "" : String(offer.negotiateFromQty),
                  }
                : // Нового предложения ещё нет: умолчания даёт политика (слайс ES), и набор
                  // один на мастер и эту страницу — вторая сборка разошлась бы с первой
                  // (урок BX о двух сборках одной витрины).
                  emptyOfferInitial({
                    kind: product.kind,
                    policy: offerPolicy?.settings,
                    payCurrency: payCurrencyOf(payLink),
                    taxPercent: newOfferTax,
                  })
            }
            scope={offerScope}
            licenseHold={licenseHold}
          />

          {effective && effective.source !== "offer" ? (
            <p className="text-[11px] text-muted mt-2">
              {t(`effectiveFrom.${effective.source}`, { percent: effective.percent })}{" "}
              <Link
                href={`/${locale}/cabinet/companies/${company.id}/loyalty`}
                className="text-accent"
              >
                {t("loyaltyLink")}
              </Link>
            </p>
          ) : null}

          {/* Условия по странам (ТЗ WPP 12.5, слайс EI): цена, налог, кэшбэк, доставка и
              возврат для одной страны. Страна под эмбарго и запрещённая производителем
              в выборе не предлагаются — действие их всё равно не исполнит (правило BI);
              страна «без разрешения» остаётся: разрешение бывает выдано, и условия
              пригодятся в тот же день. */}
          {offer ? (
            <CountryTermsManager
              companyId={company.id}
              productId={product.id}
              countries={(offerScope?.states ?? [])
                .filter((st) => st.verdict !== "embargo" && st.verdict !== "banned")
                .map((st) => st.country)}
              rows={countryTerms}
              baseCurrency={offer.currency}
              taxRegime={company.taxRegime}
              rateHints={await readRateHints(
                (offerScope?.states ?? [])
                  .filter((st) => st.verdict !== "embargo" && st.verdict !== "banned")
                  .map((st) => st.country),
              )}
            />
          ) : null}

        </section>
      ) : null}
      {/* Акция по этому предложению (ТЗ WPP 25.1, слайс EU) — вкладка «Продвижение»:
          уценка на срок, рядом с кэшбэком и рекомендациями (слайс IR). */}
      {tab === "promo" && product && offerShown ? (
        <section id="promo" className="mt-10 scroll-mt-20 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{tSale("heading")}</h2>
            <SaleManager
              companyId={company.id}
              productId={product.id}
              hasOffer={Boolean(offer)}
              live={
                liveSale
                  ? {
                      id: liveSale.id,
                      discountPercent: liveSale.discountPercent,
                      cashbackPercent: liveSale.cashbackPercent,
                      bulkDeal: liveSale.bulkDeal,
                      urgent: liveSale.urgent,
                      note: liveSale.note,
                      placeName:
                        saleShelves.find((w) => w.id === liveSale.warehouseId)?.name ?? null,
                      endsAt: liveSale.endsAt.toISOString(),
                    }
                  : null
              }
              shelves={saleShelves}
              limits={{
                discountMax: saleLimits.discountMax,
                cashbackAllowed: saleLimits.cashback.allowed,
                cashbackMin: saleLimits.cashback.min,
                cashbackMax: saleLimits.cashback.max,
              }}
              promosHref={`/${locale}/cabinet/companies/${company.id}/promos`}
              locale={locale}
            />
        </section>
      ) : null}

      {/* Наличие (слайс IR): склады, полки и «выложить на полку» — своей вкладкой, а не
          хвостом блока цены. У услуги, занятия и абонемента склада нет (правило BC). */}
      {tab === "stock" && product && stockShown ? (
        <section id="stock" className="mt-10 scroll-mt-20 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("stockHeading")}</h2>
            {stock && stock.byWarehouse.length > 0 ? (
              <ul className="text-[13px] flex flex-col gap-1">
                {stock.byWarehouse.map((row) => (
                  <li key={row.warehouseId}>
                    <Link
                      href={`/${locale}/cabinet/companies/${company.id}/warehouses/${row.warehouseId}`}
                      className="hover:text-accent"
                    >
                      {row.name}
                    </Link>
                    <span className="num text-muted"> · {row.qty}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted">{t("stockEmpty")}</p>
            )}
            {stock && stock.inTransit !== 0 ? (
              <p className="text-[13px] text-muted mt-1 num">{t("inTransit", { qty: stock.inTransit })}</p>
            ) : null}
            {shelfOut && shelfOut.sources.length > 0 ? (
              shelfOut.shelves.length > 0 ? (
                <ShelfOutForm
                  companyId={company.id}
                  productId={product!.id}
                  sources={shelfOut.sources}
                  shelves={shelfOut.shelves}
                />
              ) : (
                <p className="text-[13px] text-muted mt-3">{t("shelfOut.noShelves")}</p>
              )
            ) : null}
            <Link
              href={`/${locale}/cabinet/companies/${company.id}/warehouses`}
              className="inline-flex items-center h-12 px-4 mt-3 rounded-md border border-hairline text-sm"
            >
              {t("toWarehouses")}
            </Link>
        </section>
      ) : null}


      {/* Соответствие по странам (ТЗ WPP 17, слайс EP): чего не хватает для продажи
          именно в этой стране. Своей секцией, а не внутри блока цены: продавец, который
          только **просит** разрешение на продажу, обязан видеть это до того, как у него
          появится цена (дословно ТЗ). Указатель, а не калитка — продажу гасит экспортный
          блок EG. */}
      {tab === "compliance" && compliance.length > 0 ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{tComp("heading")}</h2>
          <p className="text-[13px] text-muted mb-3">{tComp("hint")}</p>
          <ComplianceBlock results={compliance} heading={false} />
        </section>
      ) : null}

      {/* Жизненный цикл и отзыв партии (ТЗ WPP 12.3, слайс DV) — только **хозяину**
          паспорта: бесхозный правит любое залистованное предприятие, и дать любому из
          них погасить предложения всех остальных значит вручить оружие конкуренту. */}
      {tab === "compliance" && product && product.ownerCompanyId === company.id && canEditSection(permissions, "products") ? (
        <LifecycleTools
          productId={product.id}
          companyId={company.id}
          discontinued={product.discontinuedAt !== null}
          discontinuedNote={product.discontinuedNote}
          replacement={replacement}
          recall={activeRecall}
          ownLots={ownLots.map((l) => ({
            code: l.code,
            qty: l.qty,
            expiresAt: l.expiresAt ? l.expiresAt.toISOString() : null,
          }))}
          actor="OWNER"
        />
      ) : null}

      {/* Подтверждения экспертов (ТЗ WPP 5 «Подтверждения», слайс FD) — у **стюарда**:
          просьба означает согласие хозяина на то, что имя эксперта встанет в его паспорт,
          и самостоятельного подтверждения чужого паспорта нет вовсе. */}
      {tab === "compliance" && product && accessActor && canEditSection(permissions, "products") ? (
        <AttestationTools
          companyId={company.id}
          productId={product.id}
          locale={locale}
          rows={attestations.map((a) => ({
            id: a.id,
            block: a.block,
            state: a.state,
            expertName: a.expert.name,
            expertKind: a.expert.kind,
            expertScope: a.expert.scope,
            scope: a.scope,
            docNumber: a.docNumber,
            docUrl: a.docUrl,
            issuedAt: a.issuedAt ? a.issuedAt.toISOString() : null,
            expiresAt: a.expiresAt ? a.expiresAt.toISOString() : null,
            note: a.note,
            declineReason: a.declineReason,
            mine: a.requestedByCompanyId === company.id,
          }))}
        />
      ) : null}

      {/* Экспортный контроль (слайс EG, ТЗ WPP 9.3) — во вкладке «Соответствие» (слайс IR),
          тот же распоряжающийся и то же право, что режим доступа продавцов. */}
      {tab === "compliance" && product && exportShown && exportBlock ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
              <ExportControlForm
                companyId={company.id}
                productId={product.id}
                initial={{
                  exportClass: exportBlock.exportClass,
                  exportCodes: exportBlock.exportCodes ?? "",
                  bannedCountries: exportBlock.bannedCountries,
                  reviewCountries: exportBlock.reviewCountries,
                  minAge: exportBlock.minAge === null ? "" : String(exportBlock.minAge),
                  requiresLicense: exportBlock.requiresLicense,
                  requiresKyc: exportBlock.requiresKyc,
                  requiresEndUse: exportBlock.requiresEndUse,
                  note: exportBlock.note ?? "",
                }}
              />
        </section>
      ) : null}

      {/* Варианты модели (ТЗ WPP 12.1, слайс DT): у модели — список и заведение, у
          варианта — ссылка вверх и значения его осей. */}
      {tab === "passport" && product && gate === "direct" && !product.parentId ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("variants.heading")}</h2>
          <p className="text-[13px] text-muted mb-3">{t("variants.hint")}</p>
          <VariantsManager
            companyId={company.id}
            parentId={product.id}
            locale={locale}
            axisFields={axisFields}
            axes={axesOf(variants).map((a) => ({ ...a, title: axisTitle(a) }))}
            rows={variants}
            published={product.publishedAt !== null}
          />
        </section>
      ) : null}

      {/* Уроки видеокурса (слайс EC). Раздел виден у цифровой позиции и правится тем же
          правом, что паспорт напрямую: файл нельзя положить «на рассмотрение хозяину» —
          он уже занял место на диске. */}
      {tab === "passport" && product && isCourseKind(product.kind) && gate === "direct" ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{tc("heading")}</h2>
          <CourseStudio
            companyId={company.id}
            productId={product.id}
            lessons={await readLessons(product.id)}
            grants={(await readCourseGrants(company.id, product.id)).map((g) => ({
              id: g.id,
              username: g.username,
              source: g.source,
              state: g.state,
              expiresAt: g.expiresAt ? g.expiresAt.toISOString() : null,
              deviceLimit: g.deviceLimit,
              devices: g.devices,
              saleNumber: g.saleNumber,
            }))}
            accessDays={offer?.courseAccessDays ?? null}
            deviceLimit={offer?.courseDeviceLimit ?? null}
            linkConfigured={courseLinkConfigured()}
          />
        </section>
      ) : null}

      {tab === "passport" && product && parentRow ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("variants.ownHeading")}</h2>
          <p className="text-[13px] text-muted mb-3">
            {t("variants.ofModel")}:{" "}
            <Link href={`${companyBase}/products/${parentRow.id}`} className="text-accent">
              {parentRow.name}
            </Link>
          </p>
          {gate === "direct" ? (
            <VariantValuesForm
              companyId={company.id}
              variantId={product.id}
              axes={ownValues.map((v) => ({ key: v.key, label: v.label, title: axisTitle(v) }))}
              axisFields={axisFields}
              initial={ownValues}
            />
          ) : null}
          <p className="mt-3 text-[12px] text-muted">{t("variants.inherits")}</p>
        </section>
      ) : null}

      {tab === "access" && product ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("approval.heading")}</h2>
          {/* Указатель, а не калитка (ТЗ 13.3, слайс EE): правка блока под согласованием
              уедет модератору, и об этом надо сказать **до** сохранения, а не после. */}
          <p className="text-[13px] text-muted">
            {approvalBlocks.length > 0
              ? t("approval.under", { blocks: approvalBlocks.map((b) => t(`blocks.${b}`)).join(" · ") })
              : t("approval.none")}
          </p>
          {approvalPending > 0 ? (
            <p className="mt-2 text-[13px] font-semibold text-accent">
              {t("approval.waiting", { count: approvalPending })}
            </p>
          ) : null}
          <Link
            href={`/${locale}/cabinet/companies/${company.id}/products/${product.id}/approval`}
            className="mt-3 inline-block text-[13px] underline"
          >
            {t("approval.open")}
          </Link>
        </section>
      ) : null}

      {/* Рабочее пространство паспорта (ТЗ WPP 6.1, слайс FF) — указатель на свою
          страницу: полнота по блокам, заметки на блоках и задачи этой позиции. Видят его
          те, кто в нём работает: команда стюарда и подключённый участник. */}
      {tab === "access" && product && (stewardCompanyId(product) === company.id || membership) ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("workspacePointer.heading")}</h2>
          <p className="text-[13px] text-muted">{t("workspacePointer.hint")}</p>
          <Link
            href={`/${locale}/cabinet/companies/${company.id}/products/${product.id}/workspace`}
            className="mt-3 inline-block text-[13px] underline"
          >
            {t("workspacePointer.open")}
          </Link>
        </section>
      ) : null}

      {/* Этикетки на упаковку (ТЗ WPP 13А.1, слайс FA) — указатель на свою страницу: QR
          паспорта и QR каждой партии, лист под печать. */}
      {tab === "passport" && product ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("labels.heading")}</h2>
          <p className="text-[13px] text-muted">{t("labels.hint")}</p>
          <Link
            href={`/${locale}/cabinet/companies/${company.id}/products/${product.id}/labels`}
            className="mt-3 inline-block text-[13px] underline"
          >
            {t("labels.open")}
          </Link>
        </section>
      ) : null}

      {/* Аналитика (слайс EL, ТЗ WPP 12.8) — указатель на свою страницу: чисел там много,
          и форме правки они не место. */}
      {tab === "analytics" && product && insightsFor ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("insights.heading")}</h2>
          <p className="text-[13px] text-muted">
            {insightsFor === "OWNER" ? t("insights.owner") : t("insights.seller")}
          </p>
          <Link
            href={`/${locale}/cabinet/companies/${company.id}/products/${product.id}/analytics`}
            className="mt-3 inline-block text-[13px] underline"
          >
            {t("insights.open")}
          </Link>
        </section>
      ) : null}

      {/* Закупки по этой позиции (слайс EW, ТЗ WPP 15.5 п. 4) — указатель на свою
          страницу: паспорт это канал связи с производителем, и история заказов с
          перепиской живёт там, а не в форме правки. */}
      {tab === "analytics" && product && supplyActor ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("supply.heading")}</h2>
          <p className="text-[13px] text-muted">
            {supplyActor === "PRODUCER" ? t("supply.producer") : t("supply.buyer")}
          </p>
          <Link
            href={`/${locale}/cabinet/companies/${company.id}/products/${product.id}/supply`}
            className="mt-3 inline-block text-[13px] underline"
          >
            {t("supply.open")}
          </Link>
        </section>
      ) : null}

      {/* Оптовый прайс производителя (слайс EQ, ТЗ WPP 18). Ведёт его `pricing: EDIT`
          стюарда: кто ставит цену, тот и объявляет условия (правило BE). У бесхозного
          опубликованного паспорта прайса нет ни у кого — распоряжаться им некому. */}
      {tab === "offer" && product && accessActor && canSeeSection(permissions, "pricing") ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("wholesale.heading")}</h2>
          {canEditSection(permissions, "pricing") ? (
            <WholesaleManager
              companyId={company.id}
              productId={product.id}
              rows={wholesaleRows.map((r) => ({
                id: r.id,
                scope: r.scope,
                buyerName: r.buyerName,
                country: r.country,
                minQty: r.minQty,
                price: r.price,
                currency: r.currency,
                discountPercent: r.discountPercent,
                unit: r.unit,
                validFrom: r.validFrom ? r.validFrom.toISOString().slice(0, 10) : null,
                validTo: r.validTo ? r.validTo.toISOString().slice(0, 10) : null,
                note: r.note,
                fromRequest: r.fromRequest,
              }))}
              requests={wholesaleRequests.map(requestCard)}
              buyers={wholesaleBuyers.map((b) => ({ id: b.id, name: b.displayName || b.legalName }))}
              rrp={
                product.rrpPrice && product.rrpCurrency
                  ? { price: Number(product.rrpPrice.toString()), currency: product.rrpCurrency }
                  : null
              }
            />
          ) : (
            <p className="text-[13px] text-muted">{t("wholesale.viewOnly")}</p>
          )}
        </section>
      ) : null}

      {/* Доступ продавцов (слайс EF, ТЗ WPP 9.2). Раздел только у распоряжающегося: у
          опубликованного бесхозного паспорта режимом не управляет никто. */}
      {tab === "access" && product && accessActor && canEditSection(permissions, "products") ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("access.heading")}</h2>
          <AccessManager
            companyId={company.id}
            productId={product.id}
            mode={product.sellerAccess}
            requests={accessQueue.map((r) => ({
              id: r.id,
              companyName: r.companyName,
              countryCode: r.countryCode,
              pointCount: r.pointCount,
              status: r.status,
              price: r.price,
              currency: r.currency,
              unit: r.unit,
              cashbackPercent: r.cashbackPercent,
              note: r.note,
              conditions: r.conditions,
              decisionReason: r.decisionReason,
              revoked: r.revokedAt !== null,
              revokeReason: r.revokeReason,
              hasOffer: r.hasOffer,
              countries: r.countries,
              channels: r.channels,
              endUseNote: r.endUseNote,
              decisions: r.decisions,
              exportHold: r.exportHold,
            }))}
            dealers={dealers.map((d) => ({ id: d.id, companyName: d.companyName, note: d.note }))}
          />
        </section>
      ) : null}

      {tab === "access" && product && canInvite ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("members.heading")}</h2>
          <MembersManager
            companyId={company.id}
            productId={product.id}
            members={(await readProductMembers(product.id)).map((m) => ({
              id: m.id,
              companyName: m.companyName,
              blocks: m.blocks,
              expiresAt: m.expiresAt ? m.expiresAt.toLocaleDateString(intlLocale(locale)) : null,
              live: m.live,
              revokeReason: m.revokeReason,
            }))}
            invites={(await readProductInvites(product.id)).map((i) => ({
              id: i.id,
              username: i.username,
              blocks: i.blocks,
              expiresAt: i.expiresAt.toLocaleDateString(intlLocale(locale)),
            }))}
          />
        </section>
      ) : null}

      {tab === "access" && product && membership ? (
        <section className="mt-10 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("members.mineHeading")}</h2>
          <MemberSelfBlock
            companyId={company.id}
            productId={product.id}
            blocks={membership.blocks}
          />
        </section>
      ) : null}

      {tab === "history" && product && owned && revisions.length > 0 ? (
        <section className="mt-10">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("revisionsHeading")}</h2>
          <RevisionsInbox
            companyId={company.id}
            rows={revisions.map((r) => ({
              id: r.id,
              companyName: r.company?.displayName ?? "—",
              patch: Array.isArray(r.patch) ? (r.patch as { field: string; after: unknown }[]) : [],
              createdAt: r.createdAt.toISOString(),
            }))}
          />
        </section>
      ) : null}

      {tab === "history" && product && history.length > 0 ? (
        <section className="mt-10">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("historyHeading")}</h2>
          <ProductHistory
            companyId={company.id}
            canRevert={gate === "direct"}
            rows={history.map((h) => ({
              id: h.id,
              field: h.field,
              author: h.company?.displayName ?? h.user?.username ?? h.user?.name ?? "—",
              createdAt: h.createdAt.toISOString(),
              isRevert: Boolean(h.revertOfId),
            }))}
          />
        </section>
      ) : null}
    </main>
  );
}

type ViewerCompany = NonNullable<Awaited<ReturnType<typeof getViewerCompanyById>>["company"]>;
type ViewerPermissions = Awaited<ReturnType<typeof getViewerCompanyById>>["permissions"];

/**
 * Экран мастера: читает всё, что мастеру нужно знать о предприятии (полки, занятия,
 * черновик или чужой паспорт), и отдаёт порядок шагов самому мастеру. Правила — в
 * `lib/products/wizard.ts`, поля — в `components/product/sections.tsx`.
 */
async function ProductWizardScreen({
  locale,
  company,
  permissions,
  pointScope,
  draftId,
  sellId,
}: {
  locale: string;
  company: ViewerCompany;
  permissions: ViewerPermissions;
  pointScope: readonly string[];
  draftId: string | null;
  sellId: string | null;
}) {
  const t = await getTranslations("cabinetProducts");
  const listed = company.status === "APPROVED" && !company.suspendedAt;
  const companyBase = `/${locale}/cabinet/companies/${company.id}`;

  // Возврат в черновик (`?draft=`) — только в свой: чужого снаружи нет вовсе (DH).
  const draftRow = draftId
    ? await prisma.product.findFirst({ where: { id: draftId, deletedAt: null, publishedAt: null } })
    : null;
  const draft = draftRow && stewardCompanyId(draftRow) === company.id ? draftRow : null;

  // «Продаю это» (`?sell=`) — только опубликованный паспорт: подключиться к странице,
  // которой человек не видит, нельзя.
  const sellRow = sellId
    ? await prisma.product.findFirst({ where: { id: sellId, ...VISIBLE_PRODUCT } })
    : null;

  const current = draft ?? sellRow;
  const rubricTree = await readRubricTree();
  // Шаг «Оплата» (слайс IT): есть, когда модуль приёма платежей включён (GS). Валюта ссылки
  // и ставка из профиля страны подставляются **новому** предложению — одним набором
  // умолчаний на мастер и страницу паспорта (`emptyOfferInitial`).
  const [wizardPayLink, kindTaxRates, wizardRateHint] = await Promise.all([
    prisma.companyPayLink.findUnique({ where: { companyId: company.id }, select: { hiddenAt: true, unit: true } }),
    readKindTaxRates(company),
    readRateHint(company.countryCode),
  ]);
  const wizardImageRemaining = imageAiEnabled() ? (await imageUsage(company.id)).remainingToday : 0;
  // Живые шаблоны политик (слайс ES): выбор из них — первый шаг создания (ТЗ 19.3).
  const policies = (await readPolicyRows(company.id)).filter((r) => r.archivedAt === null);
  const [warehouses, offer, stock, classOffers, slotCount] = await Promise.all([
    readWarehouses(company.id, pointScope),
    current ? readOfferForCabinet(company.id, current.id) : null,
    current ? readStockByProduct(company.id, current.id) : null,
    prisma.productOffer
      .findMany({
        where: { companyId: company.id, product: { kind: "CLASS", deletedAt: null } },
        select: { productId: true, product: { select: { name: true } } },
        orderBy: { updatedAt: "desc" },
        take: 100,
      })
      .then((rows) => rows.map((o) => ({ productId: o.productId, name: o.product.name }))),
    current ? prisma.classSlot.count({ where: { companyId: company.id, productId: current.id } }) : 0,
  ]);

  const asTarget = (row: NonNullable<typeof current>): WizardTarget => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brand,
    kind: row.kind,
    category: row.category,
    photoUrl: firstPhotoUrl(row.photos),
    ownerName: null,
    published: row.publishedAt !== null,
  });

  return (
    <main className="max-w-[1100px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={`${companyBase}/products`} className="hover:text-foreground">
          {t("title")}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("wizard.title")}</span>
      </nav>

      <header className="mb-6">
        <div className="num mb-2 text-[11px] uppercase tracking-[0.3em] text-muted">{t("wizard.kicker")}</div>
        <h1 className="text-[26px] font-bold tracking-[-0.03em] sm:text-[32px]">{t("wizard.title")}</h1>
        <p className="mt-2 text-sm text-muted">{t("wizard.subtitle")}</p>
      </header>

      {/* Залистованность — то же условие, что у кнопки «Добавить» в списке: предприятие
          на модерации витрины не наполняет. */}
      {listed ? (
        <ProductWizard
          companyId={company.id}
          locale={locale}
          /* Студия картинок (слайс GL): включается, когда черновик паспорта заведён. */
          imageAiReady={imageAiEnabled()}
          imageAiRemaining={wizardImageRemaining}
          rubricTree={rubricTree}
          policies={policies}
          companyName={company.displayName}
          // Род занятий (BN и BU): по нему мастер решает, что предлагать первым, —
          // лавке товар, студии занятие (слайс FX).
          companyCategory={company.category ?? null}
          companyIndustry={company.industry ?? null}
          // Полки первыми: шаг «Наличие» обещает покупателю «в наличии», а это считается
          // только по полкам (правило BC) — оптовый склад остаётся в списке.
          shelves={warehouses
            .filter((w) => !w.archivedAt)
            .map((w) => ({ id: w.id, name: w.name, kind: w.kind }))
            .sort((a, b) => (a.kind === "SHELF" ? 0 : 1) - (b.kind === "SHELF" ? 0 : 1))}
          perms={{
            price: canEditSection(permissions, "pricing"),
            stock: canEditSection(permissions, "warehouses"),
            classes: canSeeSection(permissions, "classes"),
          }}
          draft={
            draft
              ? {
                  ...asTarget(draft),
                  values: productFormValues(draft),
                }
              : null
          }
          sell={sellRow && !draft ? asTarget(sellRow) : null}
          offer={
            offer
              ? {
                  price: String(offer.price),
                  currency: offer.currency,
                  unit: offer.unit,
                  cashbackPercent: offer.cashbackPercent === null ? "" : String(offer.cashbackPercent),
                  referralPercent: offer.referralPercent === null ? "" : String(offer.referralPercent),
                  taxPercent: offer.taxPercent === null ? "" : String(offer.taxPercent),
                  saleRules: offer.saleRules ?? "",
                  shareSalesWithOwner: offer.shareSalesWithOwner,
                  onlineUrl: offer.onlineUrl ?? "",
                  passVisits: offer.passVisits === null ? "" : String(offer.passVisits),
                  passValidDays: offer.passValidDays === null ? "" : String(offer.passValidDays),
                  passAppliesToProductId: offer.passAppliesToProductId ?? "",
                  livePlatform: offer.livePlatform ?? "",
                  livePlatformCustom: offer.livePlatformCustom ?? "",
                  liveUrl: offer.liveUrl ?? "",
                  liveOpensMin: offer.liveOpensMin === null ? "" : String(offer.liveOpensMin),
                  cancelCutoffHours: offer.cancelCutoffHours === null ? "" : String(offer.cancelCutoffHours),
                  courseAccessDays: offer.courseAccessDays === null ? "" : String(offer.courseAccessDays),
                  courseDeviceLimit: offer.courseDeviceLimit === null ? "" : String(offer.courseDeviceLimit),
                  cancelPolicy: offer.cancelPolicy ?? "",
                  warrantyMonths: offer.warrantyMonths ? String(offer.warrantyMonths) : "",
                  warrantyTerms: offer.warrantyTerms ?? "",
                  returnDays: offer.returnDays ? String(offer.returnDays) : "",
                  returnPolicy: offer.returnPolicy ?? "",
                  providerCancelTerms: offer.providerCancelTerms ?? "",
                  status: offer.status,
                  exists: true,
                  // Мастер (слайс DK) правит страны той же формой предложения, а пустой
                  // список читается как страна предприятия (слайс EG).
                  sellCountries: offer.sellCountries,
                  sellChannels: offer.sellChannels,
                  // Режим цены (слайс ER): мастер правит его той же формой.
                  priceMode: offer.priceMode,
                  priceTiers: offer.priceTiers.map((tier) => ({
                    minQty: String(tier.minQty),
                    price: tier.price === null ? "" : String(tier.price),
                    discountPercent: tier.discountPercent === null ? "" : String(tier.discountPercent),
                  })),
                  // Видимость остатка (слайс EX): мастер правит её той же формой.
                  stockVisibility: offer.stockVisibility,
                  lotTracking: offer.lotTracking,
                  stockLowQty: offer.stockLowQty === null ? "" : String(offer.stockLowQty),
                  negotiateMinPrice: offer.negotiateMinPrice === null ? "" : String(offer.negotiateMinPrice),
                  negotiateReplyHours:
                    offer.negotiateReplyHours === null ? "" : String(offer.negotiateReplyHours),
                  negotiateFromQty: offer.negotiateFromQty === null ? "" : String(offer.negotiateFromQty),
                }
              : null
          }
          classOffers={classOffers}
          payStep={payStepApplies(companyModules(company).modules)}
          payCurrency={payCurrencyOf(wizardPayLink)}
          kindTaxRates={kindTaxRates}
          taxRegime={company.taxRegime}
          countryCode={company.countryCode}
          rateHint={wizardRateHint}
          slotCount={slotCount}
          stockQty={stock?.byWarehouse.reduce((sum, row) => sum + row.qty, 0) ?? 0}
        />
      ) : (
        <p className="text-sm text-muted border border-hairline rounded-md p-3">{t("notListed")}</p>
      )}
    </main>
  );
}
