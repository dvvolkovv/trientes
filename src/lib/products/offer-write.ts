/**
 * Запись предложения продавца — **единственная дверь** (правило BI «у числа один автор»).
 *
 * Жила внутри `src/app/actions/offers.ts`; вынесена в слайсе EN, потому что то же пишет
 * `PUT /api/merchant/v1/offers/<ref>`: вторая реализация разошлась бы с первой первым же
 * охранником — разрешение производителя (EF), жёсткий фильтр по странам (EG), лицензия на
 * ограниченную группу (EH), отзыв партии (DV), запрет продавать чужой курс (EC).
 * Прецеденты выноса: `applyDeltas` (BI), `applyFields` (EE), `editorCompany` (BC).
 *
 * Право здесь **не проверяется**: у человека его спрашивает `canWrite(gate, "pricing")`,
 * у ключа — право `offers:write`, и это два разных вопроса к двум разным сущностям.
 * Проверяет вызывающий; ядро получает уже решённого автора.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { checkAgainstMinimum } from "@/lib/terms/legal-minimum";
import { readLegalMinimum } from "@/lib/terms/read";
import { applyOfferHold } from "@/lib/export-control/apply";
import { applyLicenseHold } from "@/lib/products/license-hold";
import { sellerAccessAllows, sellerAccessFailCode } from "@/lib/products/seller-access";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";
import { logCompanyAction } from "@/lib/company-team/journal";
import { validateOffer, type OfferInput } from "@/lib/products/offers-rules";
import { notifyPassportEvent, stewardCompanyId } from "@/lib/products/notify";
import { emitOfferPriceEvent } from "@/lib/automation/passport-emit";
import { courseOfferAllowed } from "@/lib/courses/rules";
import { actorExcludeUserId, actorMeta, actorUserId, type WriteActor } from "@/lib/write-actor";
import { readPolicyRows } from "@/lib/policies/read";
import { policyForLimits } from "@/lib/policies/resolve";
import { cashbackLimits, cashbackWithinLimits } from "@/lib/policies/settings";

export type OfferWriteFail = { ok: false; reason: string };
export type OfferWriteOk = {
  ok: true;
  id: string;
  status: string;
  slug: string;
  exportHold: boolean;
  exportHoldReason: string | null;
};

const fail = (reason: string): OfferWriteFail => ({ ok: false, reason });

/**
 * Цена, единица, ставка кэшбэка и правила продажи — одно предложение на пару
 * «предприятие × товар». Модерацию предложение не проходит: его публикует уже
 * залистованное предприятие, а снимают надзор над предприятием, надзор над паспортом и
 * сам продавец паузой.
 */
export async function writeOffer(input: {
  companyId: string;
  productId: string;
  offer: OfferInput;
  actor: WriteActor;
  /** Артикул продавца. `undefined` — не названо и не меняется (слайс DU и частичный PUT EN). */
  sku?: string | null;
}): Promise<OfferWriteOk | OfferWriteFail> {
  const { companyId, productId, actor } = input;
  const v = validateOffer(input.offer);
  if (!v.ok) return fail(v.reason);

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null, suspendedAt: null, mergedIntoId: null },
    select: {
      id: true,
      slug: true,
      name: true,
      publishedAt: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      recallActiveAt: true,
      // Категория — по ней выбирается шаблон политики предприятия (слайс ES).
      category: true,
    },
  });
  // Снятый надзором или слитый паспорт предложения не принимает: цена встала бы на
  // страницу, которой нет.
  if (!product) return fail("product_not_found");
  const steward = stewardCompanyId(product);
  // Цену своему черновику продавец ставит заранее — ТЗ 9.1: «при публикации на витрину он
  // одновременно публикуется в облаке». Чужому черновику — нет: его страницы этот
  // продавец не видит, но серверное действие вызывается прямым запросом (дыра BA).
  if (!product.publishedAt && steward !== companyId) return fail("product_not_found");

  // Курс продаёт только хозяин паспорта или тот, кто его создал (слайс EC): сосед,
  // подключившийся к курсу, продавал бы **чужое видео** и забирал деньги. Это
  // единственное место, где подключение к паспорту мира ограничено, и ограничено оно там,
  // где товар — сам файл.
  const course = await prisma.product.findUnique({
    where: { id: productId },
    select: { kind: true, _count: { select: { lessons: true } } },
  });
  if (
    course &&
    !courseOfferAllowed(
      {
        kind: course.kind,
        lessonCount: course._count.lessons,
        ownerCompanyId: product.ownerCompanyId,
        createdByCompanyId: product.createdByCompanyId,
      },
      companyId,
    )
  ) {
    return fail("course_not_yours");
  }

  // Сужение абонемента — только на занятие, которое это же предприятие и ведёт: ссылка
  // на чужое занятие обещала бы покупателю вход туда, куда продавец его не пустит.
  if (v.value.passAppliesToProductId) {
    const target = await prisma.productOffer.findFirst({
      where: {
        companyId,
        productId: v.value.passAppliesToProductId,
        product: { kind: "CLASS", deletedAt: null },
      },
      select: { id: true },
    });
    if (!target) return fail("pass_target_invalid");
  }

  // Новый продавец у паспорта — повод уведомить стюарда (ТЗ 9.1). Считаем до записи:
  // `upsert` уже не скажет, была ли строка.
  const existed = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    // Цена, валюта и единица — чтобы сказать «цена изменилась» (слайс EO, ТЗ 16.3), а не
    // «предложение сохранено»: сохранение правил продажи ценой не является, и оповещение
    // о нём было бы шумом в чужой учётной системе.
    // Прежняя ставка — чтобы предел политики (слайс ES) проверял только **меняющееся**
    // значение: сузил владелец вилку, а у живого предложения стоит больше — продавец
    // обязан остаться способным поправить цену.
    // Прежние срок возврата и гарантия — чтобы законный минимум страны (слайс HC)
    // проверял только **меняющееся** значение: у живых предложений сроки стоят с
    // EJ, и ужесточение не должно запирать продавцу правку соседнего поля.
    select: {
      id: true,
      price: true,
      currency: true,
      unit: true,
      cashbackPercent: true,
      returnDays: true,
      warrantyMonths: true,
    },
  });

  // Законный минимум страны продавца (ТЗ «Правила продажи», пункт 3: «правила нельзя
  // сделать хуже законного минимума — система предупреждает и не сохраняет»). Поля
  // профиля заведены слайсом EP и до слайса HC не держали ничего.
  //
  // Нет профиля или он выключен — минимума нет (fail-open, дословно EP): выдать наше
  // умолчание за закон страны нельзя.
  const seller = await prisma.company.findUnique({
    where: { id: companyId },
    select: { country: true, countryCode: true },
  });
  const minimum = await readLegalMinimum(seller?.countryCode ?? seller?.country ?? null);
  if (minimum) {
    const verdict = checkAgainstMinimum(
      { returnDays: v.value.returnDays, warrantyMonths: v.value.warrantyMonths },
      {
        returnDays: existed?.returnDays ?? null,
        warrantyMonths: existed?.warrantyMonths ?? null,
      },
      minimum,
    );
    if (!verdict.ok) return fail(verdict.reason);
  }

  // Предел кэшбэка из политики предприятия (ТЗ WPP 19.2 «разрешён ли, диапазон», слайс
  // ES). Стоит здесь, в единственной двери записи предложения, поэтому мимо него не
  // пройдут ни форма, ни мастер, ни массовая загрузка DU, ни ключ API.
  //
  // Пределы берутся из **собственной** цепочки продавца, а не из политики паспорта:
  // предел — правило организации своим сотрудникам, и выдать чужой организации власть над
  // нашими ставками нельзя.
  const limitRows = await readPolicyRows(companyId);
  if (limitRows.length) {
    const limits = cashbackLimits(policyForLimits(limitRows, product.category).settings);
    const prevCashback = existed?.cashbackPercent === null || existed === null
      ? null
      : Number(existed.cashbackPercent);
    const verdict = cashbackWithinLimits(v.value.cashbackPercent, prevCashback, limits);
    if (!verdict.ok) return fail(verdict.reason);
  }

  // Разрешение производителя на продажу (слайс EF, ТЗ WPP 9.2). Калитка стоит **перед
  // записью**, а не на экране: серверное действие вызывается прямым запросом (дыра BA), и
  // той же калиткой защищены шаг мастера DK, применение массовой загрузки DU и запись
  // через API EN — иначе режим обходится файлом или ключом (дословно дефект DV, где отзыв
  // обходился новой строкой цены).
  //
  // Правка **уже выданного** предложения проверку проходит: разрешение у продавца есть, а
  // отозванное держит `accessRevokedAt`, и цена отозванного на витрину всё равно не идёт.
  if (!existed) {
    const accessProduct = await readAccessProduct(productId);
    if (accessProduct) {
      const view = await readSellerAccess(accessProduct, companyId);
      if (!sellerAccessAllows(view.state)) return fail(sellerAccessFailCode(view.state));
    }
  }

  const data = {
    price: new Prisma.Decimal(v.value.price),
    currency: v.value.currency,
    unit: v.value.unit,
    cashbackPercent: v.value.cashbackPercent === null ? null : new Prisma.Decimal(v.value.cashbackPercent),
    // Ставка рекомендателю (слайс GI). Пределов политики у неё нет: сколько продавец
    // обещает тому, кто приведёт покупателя, — его дело, в отличие от кэшбэка, который
    // ограничивает владелец своим же сотрудникам (решение ES).
    referralPercent: v.value.referralPercent === null ? null : new Prisma.Decimal(v.value.referralPercent),
    // Ставка налога (слайс DR) — заявление продавца: платформа налогового права не
    // исполняет и консультаций не даёт, но арифметику считает и печатает в чеке.
    taxPercent: v.value.taxPercent === null ? null : new Prisma.Decimal(v.value.taxPercent),
    saleRules: v.value.saleRules,
    onlineUrl: v.value.onlineUrl,
    passVisits: v.value.passVisits,
    passValidDays: v.value.passValidDays,
    passAppliesToProductId: v.value.passAppliesToProductId,
    // Онлайн live (слайс DZ): комната продавца, платформа и окно раскрытия. Ссылка
    // конкретного занятия живёт у слота и сильнее этой.
    livePlatform: v.value.livePlatform,
    livePlatformCustom: v.value.livePlatformCustom,
    liveUrl: v.value.liveUrl,
    liveOpensMin: v.value.liveOpensMin,
    // Срок и правила отмены записи (слайс EA). У каждого вида услуги (DY) они свои: это
    // критерий приёмки ТЗ «правила отмены задаются по каждому формату отдельно».
    cancelCutoffHours: v.value.cancelCutoffHours,
    cancelPolicy: v.value.cancelPolicy,
    // Срок доступа и число устройств у видеокурса (слайс EC). Снимок этих чисел ложится
    // на выданный доступ: условие продавец меняет, обещание выданному остаётся.
    courseAccessDays: v.value.courseAccessDays,
    courseDeviceLimit: v.value.courseDeviceLimit,
    // Страны и каналы продаж (слайс EG, ТЗ WPP 9.3). Пустой список стран читается как
    // страна предприятия: требовать страны задним числом значило бы погасить живые
    // предложения, заведённые до слайса.
    sellCountries: v.value.sellCountries,
    sellChannels: v.value.sellChannels,
    // Гарантия, возврат и правила при отмене исполнителем (ТЗ WPP 12.6, слайс EJ).
    // Гарантия производителя живёт в паспорте: на карточке показываются обе, и ни одна
    // не переопределяет другую.
    warrantyMonths: v.value.warrantyMonths,
    warrantyTerms: v.value.warrantyTerms,
    returnDays: v.value.returnDays,
    returnPolicy: v.value.returnPolicy,
    providerCancelTerms: v.value.providerCancelTerms,
    // Согласие показать продажи производителю (ТЗ WPP 12.8, слайс EL). Выключено по
    // умолчанию и включается только продавцом: его выручка — его тайна.
    shareSalesWithOwner: v.value.shareSalesWithOwner,
    // Оплата на входе (слайс IY): пишется, только когда названа — иначе форма цены, о ней
    // не знающая, тихо включала бы её обратно.
    ...(v.value.payAtEntry === undefined ? {} : { payAtEntry: v.value.payAtEntry }),
    // Режим цены и поля торга (ТЗ WPP 19.1, слайс ER). Ступени пишутся ниже, заменой
    // всего набора: «добавить одну» и «переписать все» были бы двумя дверями к одному
    // числу (правило BI).
    priceMode: v.value.priceMode,
    negotiateMinPrice:
      v.value.negotiateMinPrice === null ? null : new Prisma.Decimal(v.value.negotiateMinPrice),
    negotiateReplyHours: v.value.negotiateReplyHours,
    negotiateFromQty:
      v.value.negotiateFromQty === null ? null : new Prisma.Decimal(v.value.negotiateFromQty),
    // Что покупатель видит про остаток (ТЗ WPP раздел 7, слайс EX). Только показ: касса,
    // фильтр карты и сверка остатков это поле не читают.
    stockVisibility: v.value.stockVisibility,
    stockLowQty: v.value.stockLowQty === null ? null : new Prisma.Decimal(v.value.stockLowQty),
    // Артикул учётной системы (слайс DU). `undefined` не затирает прежний: частичная
    // запись EN не должна стирать то, чего внешняя система не назвала.
    ...(input.sku === undefined ? {} : { sku: input.sku }),
  };

  // Предложение, заведённое **после** объявления отзыва, получает hold сразу: иначе
  // отзыв обходится новой строкой цены (слайс DV).
  const hold = product.recallActiveAt ? { recallHoldAt: product.recallActiveAt } : {};
  let offer: { id: string; status: string };
  try {
    offer = await prisma.productOffer.upsert({
      where: { companyId_productId: { companyId, productId } },
      create: { companyId, productId, ...data, ...hold },
      update: { ...data, ...hold },
      select: { id: true, status: true },
    });
  } catch (err) {
    // Артикул уникален у продавца (слайс DU): занятый — отказ вслух, а не тихая правка
    // чужой строки.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return fail("sku_taken");
    throw err;
  }

  // Ступени цены (слайс ER) — заменой всего набора в одной транзакции: порог ступени
  // входит в её же ключ, и правка «от 100» на «от 120» это не правка строки, а другой
  // набор. Частичной записи у ступеней нет: прислать «одну ступень» значит не сказать,
  // что делать с остальными (правило BK о молчаливом обрезании).
  await prisma.$transaction([
    prisma.offerPriceTier.deleteMany({ where: { offerId: offer.id } }),
    ...v.value.priceTiers.map((tier) =>
      prisma.offerPriceTier.create({
        data: {
          offerId: offer.id,
          minQty: new Prisma.Decimal(tier.minQty),
          price: tier.price === null ? null : new Prisma.Decimal(tier.price),
          discountPercent:
            tier.discountPercent === null ? null : new Prisma.Decimal(tier.discountPercent),
        },
      }),
    ),
  ]);

  // Жёсткий фильтр по странам (слайс EG) считается **после** записи и одним автором:
  // предложение, заведённое в стране, которую производитель запретил, получает hold
  // сразу — иначе запрет обходится новой строкой цены (дословно дефект DV).
  const holdState = await applyOfferHold(productId, companyId);
  // Лицензия на ограниченную группу (слайс EH) — тем же правилом и в той же двери:
  // предложение алкоголя у продавца без опубликованной лицензии гаснет сразу.
  await applyLicenseHold(productId, companyId).catch((err: unknown) =>
    console.error("[restrictions] license hold failed:", err),
  );

  await logCompanyAction({
    companyId,
    actorUserId: actorUserId(actor),
    action: "OFFER_SAVED",
    subject: product.slug,
    meta: {
      price: v.value.price,
      currency: v.value.currency,
      cashbackPercent: v.value.cashbackPercent,
      referralPercent: v.value.referralPercent,
      taxPercent: v.value.taxPercent,
      // Режим цены (слайс ER): «цена договорная» это другое обещание покупателю, чем
      // число, и в журнале «кто, что и когда» ему место.
      priceMode: v.value.priceMode,
      // Согласие на показ продаж производителю (слайс EL) — решение о раскрытии своих
      // данных, и в журнале «кто, что и когда» ему место (прецедент `PUBLIC_FIELDS_SET`).
      shareSalesWithOwner: v.value.shareSalesWithOwner,
      ...actorMeta(actor),
    },
  });
  // «Изменение цены» из ТЗ 16.3. Новое предложение — тоже изменение (`priceBefore: null`):
  // для учётной системы «цена появилась» это тот же факт.
  const priceBefore = existed ? Number(existed.price) : null;
  const priceChanged =
    !existed ||
    priceBefore !== v.value.price ||
    existed.currency !== v.value.currency ||
    existed.unit !== v.value.unit;
  if (priceChanged) {
    await emitOfferPriceEvent({
      productId,
      sellerCompanyId: companyId,
      subject: product.name,
      actorUserId: actorUserId(actor),
      data: {
        productId,
        productName: product.name,
        productSlug: product.slug,
        price: v.value.price,
        priceBefore,
        currency: v.value.currency,
        unit: v.value.unit,
      },
    });
  }
  if (!existed && steward && steward !== companyId) {
    await notifyPassportEvent({
      kind: "seller_joined",
      companyId: steward,
      productId,
      productName: product.name,
      number: product.slug,
      actor: actor.name,
      excludeUserId: actorExcludeUserId(actor),
    });
  }
  return {
    ok: true as const,
    id: offer.id,
    status: offer.status,
    slug: product.slug,
    // Форма и ответ API говорят про жёсткий фильтр **словами** и сразу: погасшее
    // предложение без объяснения — тот же дефект, что кнопка рассылки в BG.
    exportHold: holdState.state?.hold ?? false,
    exportHoldReason: holdState.state?.reason ?? null,
  };
}

/** Пауза — слово самого продавца «сейчас не продаю»: модерации тут не место. */
export async function writeOfferStatus(input: {
  companyId: string;
  productId: string;
  status: "ACTIVE" | "PAUSED";
  actor: WriteActor;
}): Promise<{ ok: true; slug: string | null } | OfferWriteFail> {
  const updated = await prisma.productOffer.updateMany({
    where: { companyId: input.companyId, productId: input.productId },
    data: { status: input.status },
  });
  if (updated.count === 0) return fail("not_found");
  const product = await prisma.product.findUnique({ where: { id: input.productId }, select: { slug: true } });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: actorUserId(input.actor),
    action: "OFFER_STATUS_SET",
    // Адрес паспорта, а не его cuid: журнал «кто, что и когда» читается рассказом —
    // тот же дефект живой прогон ловил в BI (cuid заказа) и в BB (cuid предприятия).
    subject: product?.slug ?? input.productId,
    meta: { status: input.status, ...actorMeta(input.actor) },
  });
  return { ok: true as const, slug: product?.slug ?? null };
}

/**
 * Снятие предложения. Удаляется именно оно, а не остатки и не движения: продавец мог
 * перестать продавать товар, но его склад и история остаются.
 */
export async function removeOffer(input: {
  companyId: string;
  productId: string;
  actor: WriteActor;
}): Promise<{ ok: true; slug: string | null } | OfferWriteFail> {
  const product = await prisma.product.findUnique({ where: { id: input.productId }, select: { slug: true } });
  const deleted = await prisma.productOffer.deleteMany({
    where: { companyId: input.companyId, productId: input.productId },
  });
  if (deleted.count === 0) return fail("not_found");
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: actorUserId(input.actor),
    action: "OFFER_DELETED",
    subject: product?.slug ?? input.productId,
    meta: actorMeta(input.actor),
  });
  return { ok: true as const, slug: product?.slug ?? null };
}
