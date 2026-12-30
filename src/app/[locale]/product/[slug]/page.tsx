import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import type { Metadata } from "next";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { SUPPORTED_LOCALES, intlLocale } from "@/lib/locales";
import { readProductBySlug } from "@/lib/products/read";
import { readProductClassification, readRubricTree } from "@/lib/rubrics/read";
import { readTccMap } from "@/lib/classification/where";
import { formatTcc, formatTrientesNo, productTcc } from "@/lib/classification/tcc";
import { findRubricById, pathOf, rubricFields, rubricName } from "@/lib/rubrics/tree";
import { canSeeDraft } from "@/lib/products/draft-access";
import { hasQueueAccess } from "@/lib/authz/guard";
import { tokenizationReadiness } from "@/lib/products/rules";
import { passportLevel } from "@/lib/products/level";
import { liveCount, publicAttestations, readProductAttestations } from "@/lib/products/attestation-read";
import { templateFor } from "@/lib/products/templates";
import { VariantPicker, type PickerAxis } from "@/components/product/variant-picker";
import { FormatSwitch, type FormatOption } from "@/components/product/format-switch";
import {
  FORMAT_AXIS,
  defaultFormatVariant,
  formatOf,
  formatsOffered,
} from "@/lib/products/formats";
import {
  CUSTOM_AXIS,
  axesOf,
  axisKey,
  axisOptions,
  pickVariant,
  valueOfAxis,
} from "@/lib/products/variants";
import { PassportScreen, type ScreenPhoto } from "@/components/product/passport-screen";
import { ServiceBlock } from "@/components/product/service-block";
import { countPublicSlots } from "@/lib/classes/read";
import { SpeakButton } from "@/components/product/speak-button";
import { readAudioState, playable } from "@/lib/products/audio-read";
import { initialChannel, screenChannels } from "@/lib/products/audio";
import { readProductOffers } from "@/lib/products/offers-read";
import { BUYER_COUNTRY_COOKIE } from "@/lib/products/country-terms";
import { readProductPromos } from "@/lib/promos/read";
import { ProductReportDialog } from "@/components/product/report-dialog";
import { ReviewsSection } from "@/components/product/reviews-section";
import { hasExportLimits } from "@/lib/export-control/rules";
import { CourseSection } from "@/components/product/course-section";
import { isCourseKind } from "@/lib/courses/rules";
import { certMarkLabel } from "@/lib/country/marks";
import { formatHsCode } from "@/lib/country/profile";
import { readUnitSystem } from "@/lib/country/read";
import { attrOptionLabel, attrUnitLabel, type AttrTranslator } from "@/lib/products/attr-label";
import { convertUnit, numberFromText, type UnitSystem } from "@/lib/units/convert";
import { filledColumns, parseSizeChart, sizeColumnFor } from "@/lib/products/size-chart";
import { asMaterials, asSupplyChain, hasOriginFacts, originApplies } from "@/lib/products/origin";
import { safeHttpUrl } from "@/lib/safe-url";
import { AiModeratorBlock } from "@/components/product/ai-moderator-block";
import { LifecycleBanner } from "@/components/product/lifecycle-banner";
import { LotCheckBlock } from "@/components/product/lot-check";
import { LOT_QUERY, lotCheck, normalizeLotQuery } from "@/lib/products/lot-check";
import { readLotsByCode } from "@/lib/products/lot-check-read";
import { LifecycleModeratorBlock } from "@/components/product/lifecycle-moderator-block";
import { readReviewPhotos, readReviewSummaries } from "@/lib/reviews/read";
import { serializeJsonLd } from "@/lib/json-ld";
import { productJsonLd, publicProductView, type ProductSource } from "@/lib/public-api/product-view";
import { WhereToBuy } from "@/components/product/where-to-buy";
import { ClassSchedule } from "@/components/classes/schedule";
import { blockApplies } from "@/lib/products/card-layout";
import { kindSpec, isSchedulable, sessionKind } from "@/lib/products/kinds";
import { isProductCategory } from "@/lib/products/categories";
import { BuyBar, BuyBox } from "@/components/product/buy-box";
import { CardBox } from "@/components/product/card-box";
import { BoxGroup } from "@/components/product/box-group";
import { AskSeller } from "@/components/product/ask-seller";
import { cardBoxes, defaultOpenBox } from "@/lib/products/card-boxes";
import { Nearby } from "@/components/product/nearby";
import { PassportStory } from "@/components/product/passport-story";
import { ShareButton } from "@/components/share-button";
import { QrButton } from "@/components/qr-button";
import { RecommendButton } from "@/components/product/recommend-button";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { effectiveReferral } from "@/lib/referrals/rules";
import { activeClaim } from "@/lib/referrals/store";
import { visibleProfile, type StoredPersonProfile } from "@/lib/person/profile";
import { BrandLinks } from "@/components/product/brand-links";
import { primaryAction } from "@/lib/products/buy-box";
import { nearbyPlaces } from "@/lib/products/nearby";
import { readOfferCoins } from "@/lib/products/offer-coins";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { AgeGate } from "@/components/product/age-gate";
import {
  AGE_COOKIE,
  ageConfirmed,
  ageThreshold,
  parseConfirmedAge,
} from "@/lib/products/restrictions";
import { countryLabel } from "@/lib/country-label";

export const dynamic = "force-dynamic";

const SITE = "https://trientes.org";

type Params = { locale: string; slug: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale, slug } = await params;
  const product = await readProductBySlug(slug);
  if (!product) return {};
  // Бренд в заголовке — у тех же типов, у кого он есть на карточке (слайс FV): у
  // занятия его роль исполняет сама студия, и «Йога — FV бренд» во вкладке не помогает.
  const title =
    product.brand && blockApplies(product.kind, "brand") ? `${product.name} — ${product.brand}` : product.name;
  return {
    title: { absolute: `${title} · Trientes` },
    // Черновик поисковым машинам не отдаём: страница и так 404 для чужого, но помета
    // честнее молчания.
    robots: product.publishedAt === null ? { index: false, follow: false } : undefined,
    description: product.description.slice(0, 200),
    // Пересланная ссылка должна показывать товар, а не общую карточку сайта (ТЗ WPP
    // 23.2, слайс ET): картинку рисует `opengraph-image.tsx` этого же сегмента, а здесь
    // ей задаются подпись и крупный вид в X — `summary` показал бы её значком.
    openGraph: {
      type: "website",
      title,
      description: product.description.slice(0, 200),
      url: `${SITE}/${locale}/product/${slug}`,
    },
    twitter: { card: "summary_large_image", title, description: product.description.slice(0, 200) },
    alternates: {
      canonical: `${SITE}/${locale}/product/${slug}`,
      languages: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, `${SITE}/${l}/product/${slug}`])),
    },
  };
}

function photosOf(raw: unknown): ScreenPhoto[] {
  if (!Array.isArray(raw)) return [];
  const out: ScreenPhoto[] = [];
  for (const row of raw) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (typeof r.url === "string" && r.url.startsWith("/uploads/products/")) {
      const w = Number(r.w);
      const h = Number(r.h);
      out.push({
        url: r.url,
        label: typeof r.label === "string" ? r.label : undefined,
        // Размеры пишет загрузка (слайс FV). Их нет у снимков, загруженных раньше —
        // тогда кадр остаётся прежним и форму поправляет браузер.
        ...(Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : {}),
        // Метка «ИИ» (слайс GL): её ставит сервер при записи полей, значит читаем как
        // есть — покупатель должен знать, что кадр нарисован, а не снят.
        ...(r.ai === true ? { ai: true } : {}),
      });
    }
  }
  return out;
}

/** Деньги словами страницы; форматтер — чужой код, и цифры важнее оформления. */
function moneyOf(
  format: { number: (v: number, opts?: Record<string, unknown>) => string },
  price: number,
  currency: string,
): string {
  try {
    return format.number(price, { style: "currency", currency });
  } catch {
    return `${price} ${currency}`;
  }
}

function attributesOf(raw: unknown): { key: string; value: string; unit?: string }[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Record<string, unknown>[])
    .filter((r) => r && typeof r.key === "string" && typeof r.value === "string")
    .map((r) => ({
      key: String(r.key),
      value: String(r.value),
      unit: typeof r.unit === "string" ? r.unit : undefined,
    }));
}

function documentsOf(raw: unknown): {
  kind: string;
  url: string;
  label?: string;
  mark?: string;
  markCustom?: string;
  countries?: string[];
  number?: string;
  issuedBy?: string;
  expiresOn?: string;
  linkUrl?: string;
}[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Record<string, unknown>[])
    .filter((r) => r && typeof r.url === "string" && String(r.url).startsWith("/uploads/products/"))
    .map((r) => ({
      kind: typeof r.kind === "string" ? r.kind : "other",
      url: String(r.url),
      label: typeof r.label === "string" ? r.label : undefined,
      // Сертификация (ТЗ WPP 17, слайс EP): знак и его подробности лежат у документа.
      mark: typeof r.mark === "string" ? r.mark : undefined,
      markCustom: typeof r.markCustom === "string" ? r.markCustom : undefined,
      countries: Array.isArray(r.countries) ? r.countries.filter((c): c is string => typeof c === "string") : undefined,
      number: typeof r.number === "string" ? r.number : undefined,
      issuedBy: typeof r.issuedBy === "string" ? r.issuedBy : undefined,
      expiresOn: typeof r.expiresOn === "string" ? r.expiresOn : undefined,
      linkUrl: safeHttpUrl(typeof r.linkUrl === "string" ? r.linkUrl : null) ?? undefined,
    }));
}

/**
 * Значение характеристики словами: у закрытого списка в базе лежит ключ (`beginner`), и
 * печатать его покупателю нельзя. Единица шаблона тоже переводится — «мин», а не «min».
 * Спрашиваем словарь вопросом (`attrOptionLabel`), а не исключением: свободное значение
 * продавца иначе роняло `MISSING_MESSAGE` в лог прода на каждом показе.
 */
function attrValueLabel(
  a: { key: string; value: string; unit?: string },
  t: AttrTranslator,
  system: UnitSystem = "METRIC",
  /** Наше число печатается разделителем страницы: «37,8», а не «37.8» (правило EQ). */
  num: (v: number) => string = (v) => String(v),
): string {
  const value = attrOptionLabel(t, a.key, a.value);
  if (!a.unit) return value;
  const unitWord = (key: string): string => attrUnitLabel(t, key);
  const unit = unitWord(a.unit);
  // Пересчёт в систему страны покупателя (ТЗ WPP 17, слайс FB) стоит **рядом**, в
  // скобках: исходное значение заявил продавец, а пересчёт — наша арифметика, и
  // подменять одно другим нельзя (правило BI «у факта один автор»).
  const n = numberFromText(a.value);
  const converted = n === null ? null : convertUnit(n, a.unit, system);
  if (!converted) return `${value} ${unit}`;
  return `${value} ${unit} (${num(converted.value)} ${unitWord(converted.unit)})`;
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  // Подписи полей — из области кабинета, как в истории паспорта: набор тот же, и вторая
  // копия пятнадцати строк разошлась бы с первой (болезнь списка локалей, AU).
  const [t, tf, tAttest, format] = await Promise.all([
    getTranslations("products"),
    getTranslations("cabinetProducts"),
    // Слова состояния и рода эксперта живут одной копией в `attest` (слайс FD): три
    // словаря одного и того же разошлись в первом же прогоне переводов.
    getTranslations("attest"),
    getFormatter(),
  ]);

  const product = await readProductBySlug(slug);
  if (!product) notFound();
  // Дубль ведёт на главный паспорт: две страницы одного товара разошлись бы содержимым.
  if (product.mergedIntoId && product.mergedInto) permanentRedirect(`/${locale}/product/${product.mergedInto.slug}`);

  // Снятый надзором паспорт в каталоге не показывается вовсе — **кроме** модератора той
  // очереди, которая его снимала: иначе снятие необратимо через интерфейс, потому что
  // кнопка «Вернуть» живёт на этой же странице (поймано живым прогоном DQ). Тот же приём,
  // что у снятого мини-объявления в DN.
  const moderator = await hasQueueAccess("products", "VIEW");
  // Кто смотрит: нужен метке «Рекомендует @ник» и кнопке «Рекомендовать» (слайс GI).
  const viewerId = ((await auth())?.user as { id?: string } | undefined)?.id ?? null;
  if (product.suspendedAt && !moderator) notFound();
  // Черновик — только своей команде: ей нужно посмотреть страницу покупателя до того, как
  // она подпишет согласие на публикацию (слайс DH).
  const draft = product.publishedAt === null;
  if (draft && !(await canSeeDraft(product))) notFound();

  // Возрастная заслонка (ТЗ WPP 12.4, слайс EH): порог — наибольший из порогов групп и
  // заявления производителя (`exportMinAge`, EG). Читаем cookie на сервере — страница
  // `force-dynamic`, поэтому до подтверждения содержимое не отдаётся вовсе. Это
  // подтверждение, а не проверка документа, и так сказано на экране.
  // Заслонка читает только то, что этот тип позиции вообще заявляет (слайс FV): у
  // занятия, брони и абонемента групп ограничений нет, и остаток «alcohol» от прежнего
  // типа закрывал бы страницу «18+» без единого слова о причине — объясняющий блок у
  // такого паспорта не рисуется вовсе.
  const ageLimit = ageThreshold(
    blockApplies(product.kind, "restrictions") ? product.restrictions : [],
    blockApplies(product.kind, "exportControl") ? product.exportMinAge : null,
  );
  if (ageLimit !== null) {
    const jar = await cookies();
    if (!ageConfirmed(ageLimit, parseConfirmedAge(jar.get(AGE_COOKIE)?.value))) {
      return (
        <AgeGate
          threshold={ageLimit}
          title={t("age.title", { age: ageLimit })}
          text={t("age.text", { name: product.name })}
          confirm={t("age.confirm", { age: ageLimit })}
          leave={t("age.leave")}
          notice={t("age.notice")}
        />
      );
    }
  }

  const query = await searchParams;
  // Виды занятия (слайс DY). Черновой вид в переключатель не идёт: снаружи его нет
  // (решение DH), и сегмент вёл бы в 404 — свою команду это не касается, ей черновик
  // показывается целиком.
  const family = draft || moderator ? product.family : product.family.filter((v) => v.published);
  const familyFormats = formatsOffered(family);
  const myFormat = formatOf(product.variantValues);
  // `?variant=` — та самая «своя ссылка у вида» из ТЗ: принимаем и слаг вида, и ключ
  // формата, и ведём на канонический адрес вида — иначе у страницы два адреса и дубль
  // в выдаче.
  const askedVariant = typeof query["variant"] === "string" ? query["variant"].trim() : "";
  if (askedVariant) {
    const target = family.find((v) => v.slug === askedVariant || formatOf(v.values) === askedVariant);
    if (target && target.slug !== product.slug) redirect(`/${locale}/product/${target.slug}`);
  }
  // Модель с осью видов — ядро без цены и кнопки, а ТЗ требует записи за ≤4 шага: сразу
  // открываем вид по умолчанию. Код 307, не 308: вид по умолчанию меняется, когда
  // продавец включает и выключает виды, а постоянный редирект браузер кэширует навсегда.
  if (!product.parentId && familyFormats.length > 0) {
    const fallback = defaultFormatVariant(family);
    if (fallback) redirect(`/${locale}/product/${fallback.slug}`);
  }

  const photos = photosOf(product.photos);
  const attributes = attributesOf(product.attributes);
  const documents = documentsOf(product.documents);
  // Сертификат — документ со знаком (решение EP: своей таблицы нет).
  const certificates = documents.filter((d) => d.mark);
  // Страну зовём на языке страницы: ключ реестра даёт английское имя, и «Germany» на
  // русском экране — болезнь, которую живой прогон EI уже ловил.
  const landName = (code: string) => countryLabel(locale, code);

  // Баннер-экран (ТЗ 10.1): каналы считает чистая функция, пустых не бывает.
  const asked = query["screen"];
  // Первая строка раздела 10: пришёл с витрины предприятия — его предложение первым.
  // Чужой или снятый адрес порядка не меняет, а не отдаёт пустую страницу.
  const fromCompany = typeof query["from"] === "string" ? query["from"] : null;
  // Страна покупателя (ТЗ WPP 12.5, слайс EI): его выбор — cookie, которую ставит
  // переключатель, или адрес. Не выбрал — умолчание выводит `readProductOffers` из
  // данных ведущего предложения; угадывать по IP или по языку мы не берёмся.
  const askedCountry = typeof query["country"] === "string" ? query["country"] : null;
  const buyerCountry = askedCountry ?? (await cookies()).get(BUYER_COUNTRY_COOKIE)?.value ?? null;
  const [audioStates, promos, offers, reviewPhotos, ratings, unitSystem] = await Promise.all([
    readAudioState(product.id, product),
    readProductPromos(product.id),
    readProductOffers(product.id, { firstCompanyId: fromCompany, country: buyerCountry }),
    // Фото покупателей — канал «Отзывы» баннер-экрана (ТЗ 10.1, слайс DM).
    readReviewPhotos(product.id),
    // Средняя оценка — для schema.org (ТЗ 16.3): в JSON-LD она идёт только при непустом
    // счёте (правило BD), а на экране её рисует свой раздел.
    readReviewSummaries([product.id]),
    // Система единиц страны покупателя (слайс FB). Нет профиля или он выключен — метрика:
    // мы не знаем, как эта страна читает величины, и правило EP «профиль молчит»
    // сохранено дословно.
    readUnitSystem(buyerCountry),
  ]);
  const chapters = playable(audioStates);
  // Размерная сетка и колонка покупателя (слайс FB): сетка наследуется от модели тем же
  // правилом, что описание и фото, а колонку узнаёт карта стран в коде.
  // Происхождение (ТЗ WPP 5, слайс FE): сырьё и цепочка поставки. Негодная запись
  // читается как «ничего нет» — раздела без единого факта быть не должно (правило AA).
  const materials = asMaterials(product.materials);
  const supplyChain = asSupplyChain(product.supplyChain);
  const showOrigin = originApplies(product.kind) && hasOriginFacts({
    manufacturer: product.manufacturerName,
    country: product.originCountry,
    materials,
    supplyChain,
  });

  const sizeParsed = parseSizeChart(product.sizeChart);
  // Сетка бывает у товара (FB): у занятия в базе могла остаться с прежнего типа, но
  // показывать «обхват груди» занятию по йоге нельзя (слайс FV).
  const sizeChart = sizeParsed.ok && blockApplies(product.kind, "sizeChart") ? sizeParsed.value : null;
  const sizeCols = sizeChart ? filledColumns(sizeChart) : [];
  const buyerSizeColumn = sizeColumnFor(buyerCountry);
  const sizeHasMeasure = Boolean(sizeChart?.rows.some((r) => r.measureCm !== undefined));
  /** Мерка: сантиметры продавца и наш пересчёт рядом — тем же правилом, что величины. */
  const num = (v: number): string => format.number(v);
  const sizeMeasure = (cm: number): string => {
    const inches = convertUnit(cm, "cm", unitSystem);
    const base = `${num(cm)} ${t("attrUnit.cm")}`;
    return inches ? `${base} (${num(inches.value)} ${t("attrUnit.in")})` : base;
  };
  const manuals = documents.filter((d) => d.kind === "manual");
  // Партия с упаковки (ТЗ 13А.1, слайс FA): метка привела человека сюда с кодом в адресе,
  // и его вопрос конкретнее общей плашки — моя ли это партия. Отзыв читается и у модели:
  // он объявляется на паспорт и каскадит на варианты (DV, EZ).
  const liveRecall = product.recalls[0] ?? product.parent?.recalls[0] ?? null;
  const askedLot = normalizeLotQuery(query[LOT_QUERY]);
  const lotView = askedLot
    ? lotCheck({
        code: askedLot,
        lots: await readLotsByCode(product.id, askedLot),
        recall: liveRecall
          ? {
              mode: liveRecall.mode,
              scope: liveRecall.scope,
              codes: liveRecall.batchCodes,
              reason: liveRecall.reason,
              instruction: liveRecall.instruction,
            }
          : null,
      })
    : null;
  // Глава «Условия у продавца» — живые числа предложения, поэтому синтезом её не
  // записываем (решение DL): текст собирается здесь, на языке страницы, и читается
  // голосом устройства.
  const first = offers.offers[0] ?? null;
  // Блоки 3–5 карточки покупателя: монеты читаются только у ведущего предложения
  // (запрос на каждого из пятидесяти продавцов рисовал бы страницу вдвое дольше),
  // действие — чистой функцией по типу позиции, места — с координатами.
  const coins = first ? await readOfferCoins(first) : [];
  // Есть ли куда записываться (слайс FV): у занятия без единого живого слота кнопки
  // «Записаться» нет вовсе — она вела бы в раздел, где написано «занятий ещё нет».
  const slotCount = isSchedulable(product.kind) ? await countPublicSlots(product.id) : 0;
  const action = primaryAction({
    kind: product.kind,
    offerCount: offers.offers.length,
    format: myFormat,
    hasSlots: slotCount > 0,
    // Режим цены ведущего предложения (слайс ER): у договорной и «по запросу» главное
    // действие — попросить цену, и оно ведёт туда, где просьба подаётся.
    priceMode: first?.priceMode ?? null,
  });
  const places = nearbyPlaces(offers.offers);
  const shareUrl = `${SITE}/${locale}/product/${product.slug}`;

  // Реферальная рекомендация (слайс GI, ТЗ универсального профиля). Ставку обещает
  // ведущий продавец, умолчание наследуется от паспорта — ближайшая к продавцу
  // побеждает (порядок BD). Нет ставки — программы нет, и кнопки не будет вовсе: «без
  // неё кнопка работает как обычное «Поделиться»» (ТЗ дословно), а она тут и так есть.
  const referralRate =
    first && !draft
      ? effectiveReferral({
          offer: first.referralPercent,
          passport: product.referralPercent === null ? null : Number(product.referralPercent),
        })
      : null;
  // Метка «Рекомендует @ник» — у того, за кем закреплена живая ссылка на этот паспорт.
  const myReferral = viewerId ? await activeClaim(viewerId, product.id) : null;
  const referrerCard = myReferral
    ? visibleProfile(
        (await prisma.personProfile.findUnique({ where: { userId: myReferral.recommender.id } })) as StoredPersonProfile | null,
        myReferral.recommender,
        "guest",
      )
    : null;
  const termsText = first
    ? [
        t("screen.termsSeller", { name: first.companyName }),
        t("screen.termsPrice", {
          // Цена — в валюте продавца и форматом страницы: «20 EUR» читается голосом
          // как «двадцать и-ю-эр», а не как деньги.
          price: moneyOf(format, first.price, first.currency),
          unit: t(`whereToBuy.units.${first.unit}`),
        }),
        first.cashbackPercent !== null ? t("screen.termsCashback", { percent: first.cashbackPercent }) : null,
        first.places[0]?.city ? t("screen.termsPlace", { place: first.places[0].city }) : null,
      ]
        .filter(Boolean)
        .join(". ")
    : null;
  const channels = screenChannels({
    photoCount: photos.length,
    hasVideo: Boolean(product.videoUrl),
    audioCount: chapters.length,
    hasUsage: Boolean(product.usage?.trim()),
    manualCount: manuals.length,
    reviewPhotoCount: reviewPhotos.length,
    promoCount: promos.length,
  });
  const channel = initialChannel(channels, typeof asked === "string" ? asked : null);

  // Уровень полноты L1–L4 (ТЗ WPP, раздел 5): бейдж покупателю и список недостающего
  // продавцу в кабинете считает одна и та же чистая функция.
  // Подтверждения экспертов (ТЗ WPP 5, слайс FD): живое даёт L4 и бейдж «Проверено
  // экспертом», истёкшее и устаревшее после правки блока показываются с пометкой —
  // «лаборатория проверяла прежний вид паспорта» честнее молчания (правило BN).
  const attestRows = publicAttestations(await readProductAttestations(product.id));
  const level = passportLevel({
    kind: product.kind,
    category: product.category,
    name: product.name,
    description: product.description,
    photoCount: photos.length,
    documentCount: documents.length,
    usage: product.usage,
    hasOrigin: Boolean(product.ownerCompanyId || product.manufacturerName),
    attributes,
    attestations: liveCount(attestRows),
  });
  // Подпись характеристики берётся из шаблона: ключ `netWeight` покупателю ничего не
  // говорит, а у шаблонного поля подпись есть на всех языках.
  // Шаблон направления сильнее категории (слайс DX): у йоги спрашивают коврик, у
  // плавания — бассейн, и подпись такого поля берётся из справочника.
  const rubricTree = product.rubricId ? await readRubricTree({ includeArchived: true }) : [];
  // Коды позиции для служебного раздела (слайс JV): свой код класса и международные.
  const [tccMap, productCodes] = await Promise.all([
    readTccMap(),
    readProductClassification(product.rubricId ?? null, product.rubricStyleIds ?? []),
  ]);
  const productTccCode = productTcc(product.rubricId ?? null, product.rubricStyleIds ?? [], product.category, tccMap);
  const rubricNode = findRubricById(rubricTree, product.rubricId);
  const rubricPath = rubricNode ? pathOf(rubricTree, rubricNode, locale) : [];
  const rubricStyleNames = rubricNode
    ? rubricNode.children.filter((s) => product.rubricStyleIds.includes(s.id)).map((s) => rubricName(s.names, locale))
    : [];
  const attrLabels = new Map(
    templateFor(product.kind, product.category, rubricNode ? rubricFields(rubricNode) : []).map(
      (f) => [f.key, f] as const,
    ),
  );

  // Переключатель вариантов (ТЗ WPP 12.1, слайс DT). Оси задал первый вариант модели,
  // подписи считает страница — она знает язык и шаблон, а второй разбор шаблона в
  // браузере разошёлся бы с первым.
  const familyAxes = axesOf(family).filter((axis) => axis.key !== FORMAT_AXIS);
  const formatOptions: FormatOption[] = familyFormats.map((f) => {
    const target = family.find((v) => formatOf(v.values) === f);
    return {
      format: f,
      label: t(`format.${f}`),
      href: `/${locale}/product/${target?.slug ?? product.slug}`,
      current: f === myFormat,
    };
  });
  const pickerAxes: PickerAxis[] = familyAxes.map((axis) => {
    const field = attrLabels.get(axis.key);
    const title =
      axis.key === CUSTOM_AXIS
        ? (axis.label ?? "")
        : field
          ? t(`attr.${axis.key}`)
          : axis.key;
    const currentValue = valueOfAxis(product.variantValues, axis);
    return {
      key: axisKey(axis),
      label: title,
      options: axisOptions(family, axis).map((value) => {
        const target = pickVariant(family, axis, value, product.variantValues);
        return {
          value,
          label: attrValueLabel({ key: axis.key, value, unit: field?.unit }, t),
          href: `/${locale}/product/${target?.slug ?? product.slug}`,
          current: currentValue === value,
        };
      }),
    };
  });

  const readiness = tokenizationReadiness({
    kind: product.kind,
    name: product.name,
    category: product.category,
    description: product.description,
    photoCount: photos.length,
    documentCount: documents.length,
    gtin: product.gtin,
    ownerCompanyId: product.ownerCompanyId,
  });

  /**
   * schema.org Product (ТЗ 16.3, слайс EM) — из того же публичного представления, что
   * отдаёт открытый API: «что у паспорта публично» обязано иметь одного автора, иначе
   * разметка для поисковых машин разойдётся с ответом машине (урок BX).
   *
   * У черновика и у снятого надзором разметки нет вовсе: снаружи их не существует (DH),
   * и объявлять поисковой машине товар, которого она не увидит, незачем.
   */
  const rating = ratings.get(product.id) ?? null;
  const productLd =
    draft || product.suspendedAt
      ? null
      : productJsonLd(
          publicProductView({
            product: product as unknown as ProductSource,
            offers: offers.offers,
            rating:
              rating && rating.count > 0 && rating.average !== null
                ? { average: rating.average, count: rating.count }
                : null,
            origin: SITE,
            locale,
          }),
        );

  /*
    Ящики карточки (слайс FY). Страница отвечает на один вопрос — **есть ли чем
    наполнить**, а порядок и отсев по типу решает чистая `cardBoxes`: вторая копия
    порядка разошлась бы с первой в первую же правку (болезнь AU).

    Пустой ящик не рисуется вовсе: раздел, который нечем наполнить, это шум (BI).
  */
  const boxes = cardBoxes(product.kind, {
    overview:
      Boolean(product.description) ||
      Boolean(product.usage && !channels.includes("usage")) ||
      Boolean(product.ingredients && blockApplies(product.kind, "ingredients")),
    // У занятия раздел есть всегда (он и говорит «занятий ещё нет»); у услуги и аренды
    // (JF) — только когда время приёма стоит: без него договариваются в сообщении.
    schedule: kindSpec(product.kind).meter === "slots" || (sessionKind(product.kind) && slotCount > 0),
    lessons: isCourseKind(product.kind),
    // «Где купить» показываем всегда: ноль — это ноль, и раздел честно говорит «пока
    // никто не продаёт», а молчание читалось бы как «тут ничего нет» (правило BC).
    "where-to-buy": true,
    specs:
      attributes.length > 0 ||
      sizeChart !== null ||
      ((product.warrantyMonths !== null || Boolean(product.warrantyTerms)) &&
        blockApplies(product.kind, "warranty")),
    nearby: places.length > 0,
    // Черновик отзывов не показывает: снаружи его нет, а своей команде обсуждать нечего.
    reviews: !draft,
    ask: Boolean(first),
    docs:
      showOrigin ||
      (hasExportLimits(product) && blockApplies(product.kind, "exportControl")) ||
      attestRows.length > 0 ||
      certificates.length > 0 ||
      Boolean(product.hsCode && blockApplies(product.kind, "customs")) ||
      documents.length > 0,
    service: true,
  });
  // Один штамп «сейчас» на всю отрисовку: вызов часов внутри JSX — нечистая функция в
  // рендере, и у двух сертификатов он давал бы два разных «сейчас».
  const now = new Date();
  const openBox = defaultOpenBox(boxes);
  const box = (key: (typeof boxes)[number]) => boxes.includes(key);

  return (
    <main
      className={`max-w-[1100px] mx-auto px-4 md:px-12 py-10 ${
        // Закреплённая снизу полоса закрывала бы последний раздел: отступ ровно под неё
        // и только на телефоне, где полоса есть.
        action ? "pb-28 md:pb-10" : ""
      }`}
    >
      {productLd ? (
        <script
          type="application/ld+json"
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(productLd) }}
        />
      ) : null}
      {draft ? (
        <p className="mb-6 rounded-md border border-hairline bg-card p-3 text-sm">{t("draftNotice")}</p>
      ) : null}
      {/* Пришёл по метке с упаковки (слайс FA) — его партия стоит первой: вопрос «моя
          ли это партия» конкретнее общего перечня отозванных. */}
      {lotView ? <LotCheckBlock view={lotView} /> : null}
      {/* Состояние паспорта (ТЗ 12.3): отзыв партии громко и с инструкцией, снятие с
          производства — спокойной строкой, замена — ссылкой. Выше описания и цены:
          «не используйте эту вещь» человек обязан увидеть до того, как решит купить. */}
      <LifecycleBanner
        view={{
          locale,
          discontinuedAt: product.discontinuedAt,
          discontinuedNote: product.discontinuedNote,
          replacedBy: product.replacedBy,
          // У варианта строка отзыва лежит у модели: отзыв объявляется на паспорт и
          // каскадит на варианты (слайс DV).
          recall: liveRecall,
          // Партия человека отозвана — адресный блок уже назвал причину и инструкцию, и
          // второй блок об одном читался бы как второе событие (правило CV).
          hideRecall: !!lotView?.recalled,
        }}
      />
      <nav className="text-xs text-muted mb-6">
        <Link href={`/${locale}/products`} className="hover:text-foreground">
          {t("title")}
        </Link>
        <span className="mx-2">/</span>
        <span>{t(`kind.${product.kind}`)}</span>
        <span className="mx-2">·</span>
        {/* Категория из закрытого реестра переводится; незнакомая печатается как есть,
            а не точечным путём ключа — строка в базе могла пережить правку реестра
            (правило журнала: незнакомый код показывается как есть). */}
        {rubricPath.length ? (
          <Link href={`/${locale}/products?rubric=${rubricNode!.slug}`} className="hover:text-foreground">
            {[...rubricPath, ...rubricStyleNames].join(" › ")}
          </Link>
        ) : (
          <span>{isProductCategory(product.category) ? t(`category.${product.category}`) : product.category}</span>
        )}
      </nav>

      <div className="grid md:grid-cols-2 gap-8">
        {channel ? (
          <PassportScreen
            channels={channels}
            initial={channel}
            photos={photos}
            videoUrl={product.videoUrl}
            chapters={chapters.map((c) => ({
              chapter: c.chapter,
              url: c.row!.url,
              text: c.text,
              generated: c.row!.generated,
            }))}
            usage={product.usage}
            manuals={manuals.map((m) => ({
              url: m.url,
              label: m.label ?? t(`documentKind.${m.kind}`),
              image: !m.url.endsWith(".pdf"),
            }))}
            promos={promos.map((p) => ({ id: p.id, title: p.title, body: p.body }))}
            reviewPhotos={reviewPhotos}
            terms={termsText}
            productName={product.name}
            language={product.language}
            locale={locale}
          />
        ) : (
          <div className="flex aspect-[4/3] items-center justify-center rounded-lg bg-hairline/30 text-5xl opacity-40">
            📦
          </div>
        )}

        <div>
          {/*
            Уровень полноты паспорта (DG) уехал в служебный раздел внизу (слайс FV):
            покупателю «L1 · Базовый» над названием не говорит ничего и читается как
            оценка самой вещи. Бейдж эксперта остаётся: это утверждение о вещи.
          */}
          <div className="mb-2 flex flex-wrap items-center gap-2 empty:hidden">
            {/* Бейдж «Проверено экспертом» (ТЗ WPP 10) — только при живом подтверждении. */}
            {attestRows.some((a) => a.state === "live") ? (
              <span className="inline-flex h-7 items-center rounded-full border border-accent px-3 text-[12px] font-semibold text-accent">
                {t("attest.badge")}
              </span>
            ) : null}
          </div>
          <h1 className="text-[28px] md:text-[34px] font-bold tracking-[-0.02em] leading-tight mb-2">{product.name}</h1>
          {product.brand && blockApplies(product.kind, "brand") ? (
            <p className="text-muted mb-1">{product.brand}</p>
          ) : null}

          {product.owner ? (
            <Link href={`/${locale}/companies/${product.owner.id}`} className="inline-flex items-center gap-2 text-sm text-accent mb-4">
              {product.owner.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={product.owner.logoUrl} alt="" className="w-5 h-5 rounded-full object-cover" />
              ) : null}
              {t("byManufacturer", { name: product.owner.displayName })}
            </Link>
          ) : product.manufacturerName && blockApplies(product.kind, "origin") ? (
            <p className="text-sm text-muted mb-4">{t("manufacturerStated", { name: product.manufacturerName })}</p>
          ) : null}
          {/* «Ни один производитель не подтвердил этот паспорт» — служебная строка: про
              занятие по йоге она читается как «студия непроверенная». Она осталась, но в
              служебном разделе внизу (слайс FV). */}

          {/* Штрихкод носит упаковка: у услуги, занятия, брони и абонемента его не бывает
              вовсе, и у таких паспортов он остаётся служебной строкой внизу. */}
          {product.gtin && blockApplies(product.kind, "gtin") ? (
            <p className="num text-sm mb-4">
              <span className="text-muted">{t("gtin")}: </span>
              {product.gtin}
            </p>
          ) : null}

          {/* Ссылки бренда (ТЗ WPP 23.2, слайс ET): сайт и соцсети — рядом с брендом, а
              не внизу страницы: это часть опознания вещи. У черновика они видны своей
              команде вместе со всей страницей (слайс DH). */}
          {blockApplies(product.kind, "brand") ? (
            <BrandLinks website={product.brandWebsite} socials={product.socials} />
          ) : null}

          {/* Ряд действий карточки: озвучка (если записей нет), заявка на владение,
              «Поделиться» и QR (ТЗ 23.2). Сетка в два столбца — четыре кнопки во всю
              ширину заняли бы экран телефона целиком; окна «поделиться» и QR
              раскрываются под ними на оба столбца. Вид — те же `CARD_ACTION`, что у
              карточки предприятия: второго набора правил вида не заводим (AU). */}
          <div className="mb-6 grid grid-cols-2 gap-2">
            {/* Запасной путь: записанных глав нет — читает голос устройства, как было
                до слайса DL. Есть главы — канал «Послушать» в экране сильнее, и вторая
                кнопка с тем же словом была бы неоднозначной (правило AI). */}
            {chapters.length === 0 ? (
              <SpeakButton
                text={`${product.name}. ${product.description}${product.usage ? `. ${product.usage}` : ""}`}
                lang={product.language}
                label={t("listen")}
                stopLabel={t("listenStop")}
              />
            ) : null}
            {/* Адресный `?screen=` остаётся для ссылки «сразу на инструкцию», но
                человек делится товаром, а не каналом. Черновиком делиться нечем:
                снаружи его нет (слайс DH). */}
            {!draft ? (
              <>
                <ShareButton
                  payload={{ title: product.name, text: product.name, url: shareUrl }}
                  className={CARD_ACTION}
                  panelClassName="col-span-2 bg-card"
                />
                <QrButton text={shareUrl} className={CARD_ACTION} panelClassName="col-span-2 bg-card" />
                {/* «Рекомендовать» (слайс GI) — только когда за кнопкой стоит обещание
                    продавца: без ставки она была бы вторым словом для «Поделиться»
                    (ТЗ дословно, правило BI). Вошедшему: ссылку надо за кем-то числить. */}
                {referralRate && viewerId ? (
                  <RecommendButton
                    productId={product.id}
                    companyId={first!.companyId}
                    productName={product.name}
                    percent={referralRate.percent}
                    origin={SITE}
                    locale={locale}
                    className={CARD_ACTION}
                    panelClassName="col-span-2"
                  />
                ) : null}
              </>
            ) : null}
          </div>

          {/* Виды занятия (ТЗ «Переключатель в карточке»): сегменты с фиксированными
              словами стоят выше чипов — вид меняет цену, кнопку и детали, а размер
              только цену. */}
          <FormatSwitch
            options={formatOptions}
            hint={
              product.overridden.length > 0
                ? t("formats.overridden", {
                    fields: product.overridden.map((f) => tf(`field.${f}`)).join(", "),
                  })
                : null
            }
          />

          {/* Блок «вариант» (ТЗ 12.1): переключатель стоит над ценой — у размеров она
              разная, и выбрать вариант надо прежде, чем читать цену. */}
          <VariantPicker
            axes={pickerAxes}
            model={
              product.parent
                ? {
                    name: product.parent.name,
                    href: `/${locale}/product/${product.parent.slug}`,
                    label: t("variants.model"),
                  }
                : null
            }
            hint={!product.parentId && pickerAxes.length > 0 ? t("variants.choose") : null}
          />

          {/* Блоки 3 и 4 (ТЗ 10): цена с кэшбэком и монетами, затем главное действие.
              Описание уехало **под** них: на десктопе блоки 1–5 обязаны быть видны без
              прокрутки, а три абзаца описания их вытесняли. */}
          {/* «Рекомендует @ник» (ТЗ): метка стоит над ценой — человек пришёл по чужой
              ссылке, и знать об этом он должен до того, как купит. */}
          {myReferral && referrerCard ? (
            <p className="mb-3 rounded-xl border border-accent/40 bg-accent/5 p-3 text-sm">
              {t("referralBadge", {
                who: referrerCard.name ?? (referrerCard.username ? `@${referrerCard.username}` : ""),
              })}
            </p>
          ) : null}

          <BuyBox
            locale={locale}
            offer={first ? { ...first, productId: product.id } : null}
            offerCount={offers.offers.length}
            coins={coins}
            action={action}
          />
        </div>
      </div>

      {/* Группы ограничений — предупреждение, а не справка, поэтому остаются на виду:
          прятать «18+» или «алкоголь» за раскрытием нельзя (ТЗ WPP 12.4, слайс EH). */}
      {/* Группы ограничений (ТЗ WPP 12.4, слайс EH). Покупателю это честная строка о
          том, чем товар является, а не предупреждение о нашей проверке: лицензию
          продавца и возраст заявляет он сам, а судит их модератор и жалоба. */}
      {product.restrictions.length > 0 && blockApplies(product.kind, "restrictions") ? (
        <section className="mt-6 rounded-lg border border-hairline p-4">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("restrictions.heading")}</h2>
          <ul className="flex flex-col gap-2 text-[13px]">
            {product.restrictions.map((key) => (
              <li key={key}>{t(`restrictions.key.${key}`)}</li>
            ))}
          </ul>
          <p className="mt-3 text-[12px] text-muted">{t("restrictions.note")}</p>
        </section>
      ) : null}

      {/*
        Ящики (слайс FY). Баннер и цена остаются наверху, всё остальное свёрнуто, и
        открыт ровно один — замер живой карточки 13 декабря дал 3664 пикселя одной
        лентой на экране 390, описание пятым блоком, а запись седьмым.

        Порядок и отсев — чистая `cardBoxes`: страница отвечает, есть ли чем наполнить,
        а правило живёт в одном месте (урок BX о двух сборках витрины). Якоря те же,
        что были у разделов (`schedule`, `where-to-buy`, `reviews`, `nearby`): по ним
        ведут главное действие и ссылки из кабинета продавца.
      */}
      <BoxGroup className="mt-8 max-w-[860px]">
        {box("overview") ? (
          <CardBox id="overview" icon="book" title={t("boxes.overview")} open={openBox === "overview"}>
          {/* Подзаголовка «Описание» тут нет: он дословно повторял бы имя ящика —
              одна вещь двумя именами (болезнь BQ). Применение и состав подписаны: их
              в ящике несколько. */}
          <section className="mb-6">
            <p className="whitespace-pre-line leading-relaxed">{product.description}</p>
          </section>

          {/* Применение переехало каналом экрана (ТЗ 10.1, слайс DL): тот же текст
              вторым разделом ниже — дубль, а «один факт — одно место» (правило CV).
              Канала нет только когда применение не заполнено. */}
          {product.usage && !channels.includes("usage") ? (
            <section className="mb-6">
              <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("usageHeading")}</h2>
              <p className="whitespace-pre-line leading-relaxed">{product.usage}</p>
            </section>
          ) : null}

          {product.ingredients && blockApplies(product.kind, "ingredients") ? (
            <section className="mb-6">
              <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("ingredientsHeading")}</h2>
              <p className="whitespace-pre-line leading-relaxed">{product.ingredients}</p>
            </section>
          ) : null}
          </CardBox>
        ) : null}

        {/* Расписание — главное действие занятия: человек пришёл записаться, а цена и
            место названы в самой строке расписания (слайс DI). */}
        {box("schedule") ? (
          <CardBox
            id="schedule"
            icon="cal"
            title={t(sessionKind(product.kind) ? "boxes.sessions" : "boxes.schedule")}
            note={
              slotCount > 0
                ? t(sessionKind(product.kind) ? "boxes.sessionCount" : "boxes.slotCount", { count: slotCount })
                : t("boxes.noSlots")
            }
            open={openBox === "schedule"}
          >
            <ClassSchedule
              productId={product.id}
              slug={product.slug}
              locale={locale}
              sellerCompanyId={slotCount === 0 ? (first?.companyId ?? null) : null}
              sessions={sessionKind(product.kind)}
            />
          </CardBox>
        ) : null}

        {box("lessons") ? (
          <CardBox id="lessons" icon="play" title={t("boxes.lessons")} open={openBox === "lessons"}>
      {/* Уроки видеокурса (слайс EC): бесплатное превью смотрят все, остальное — по
          доступу. Раздел стоит перед «где взять» по той же причине, что расписание:
          сперва что внутри, потом у кого купить. */}
      {isCourseKind(product.kind) ? <CourseSection productId={product.id} locale={locale} /> : null}
          </CardBox>
        ) : null}

        {box("where-to-buy") ? (
          <CardBox
            id="where-to-buy"
            icon="bag"
            title={t("boxes.whereToBuy")}
            note={offers.offers.length > 0 ? t("boxes.offerCount", { count: offers.offers.length }) : null}
            open={openBox === "where-to-buy"}
          >
      {/* Где взять — предложения продавцов и полки с остатком (слайс BC). */}
      <WhereToBuy productId={product.id} slug={product.slug} locale={locale} data={offers} />
          </CardBox>
        ) : null}

        {box("specs") ? (
          <CardBox id="specs" icon="list" title={t("boxes.specs")} open={openBox === "specs"}>
      {attributes.length > 0 ? (
        <section className="mt-7 first:mt-0">
          {/* `table-fixed` и перенос по словам: длинное значение иначе не даёт таблице
              сжаться, и страница ехала вбок на 280 px (измерение, не глаз). */}
          <table className="w-full table-fixed text-sm border border-hairline rounded-lg overflow-hidden">
            <tbody>
              {attributes.map((a) => (
                <tr key={a.key} className="border-b border-hairline last:border-0">
                  <td className="px-3 py-2 text-muted w-1/3 break-words">
                    {attrLabels.get(a.key)?.label ?? (attrLabels.has(a.key) ? t(`attr.${a.key}`) : a.key)}
                  </td>
                  <td className="px-3 py-2 num break-words">{attrValueLabel(a, t, unitSystem, num)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
      {/* Размерная сетка (ТЗ WPP 17, слайс FB). Это **заявление продавца**, а не наша
          таблица соответствия: сетки у брендов разные, и общая таблица «M = US 8» врала
          бы у половины марок. Платформа делает два дела — показывает таблицу и помечает
          колонку покупателя по выбранной им стране. Порядок колонок не меняется:
          переставленные колонки читались бы как другая таблица. */}
      {sizeChart ? (
        <section className="mt-7 first:mt-0">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("sizeChart.heading")}</h2>
          {/* Колонок до семи, и на 280 px они сжались бы в нечитаемое. Поэтому таблица
              прокручивается **внутри своей рамки**, а не растягивает страницу. */}
          <div className="overflow-x-auto rounded-lg border border-hairline">
            <table className="w-full min-w-[26rem] text-sm">
              <thead>
                <tr className="border-b border-hairline text-[11px] uppercase tracking-[0.14em] text-muted">
                  <th className="px-3 py-2 text-start font-normal">{t("sizeChart.label")}</th>
                  {sizeCols.map((c) => (
                    <th key={c} className="px-3 py-2 text-start font-normal">
                      {t(`sizeChart.column.${c}`)}
                      {c === buyerSizeColumn ? (
                        <span className="ms-1 text-fg">· {t("sizeChart.yours")}</span>
                      ) : null}
                    </th>
                  ))}
                  {sizeHasMeasure ? (
                    <th className="px-3 py-2 text-start font-normal">
                      {sizeChart.measureLabel ?? t("sizeChart.measure")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {sizeChart.rows.map((r, i) => (
                  <tr key={`${r.label}-${i}`} className="border-b border-hairline last:border-0">
                    <td className="px-3 py-2">{r.label}</td>
                    {sizeCols.map((c) => (
                      <td
                        key={c}
                        className={c === buyerSizeColumn ? "px-3 py-2 num font-medium" : "px-3 py-2 num text-muted"}
                      >
                        {r[c] ?? "—"}
                      </td>
                    ))}
                    {sizeHasMeasure ? (
                      <td className="px-3 py-2 num text-muted">
                        {r.measureCm === undefined ? "—" : sizeMeasure(r.measureCm)}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Три честных состояния, и ни одно не молчит: колонка покупателя отмечена; она
              есть в карте стран, но продавец её не заполнил; страна не выбрана вовсе.
              Одна общая фраза «столбец отмечен» врала бы в двух случаях из трёх (живой
              прогон поймал это на стране без профиля). */}
          <p className="mt-2 text-[11px] text-fg">
            {!buyerSizeColumn
              ? t("sizeChart.pickCountry")
              : sizeCols.includes(buyerSizeColumn)
                ? t("sizeChart.marked")
                : t("sizeChart.noColumn")}
          </p>
          <p className="mt-2 text-[11px] text-muted">{t("sizeChart.note")}</p>
        </section>
      ) : null}
      {/* Гарантия **производителя** (ТЗ WPP 12.6, слайс EJ). Гарантия продавца стоит в
          его строке раздела «Где взять»: ТЗ требует показывать обе, и ни одна не
          переопределяет другую. Пусто — раздела нет вовсе: «гарантия не названа» это
          утверждение продавца, а не производителя, и выдумывать его нельзя. */}
      {(product.warrantyMonths !== null || product.warrantyTerms) && blockApplies(product.kind, "warranty") ? (
        <section className="mt-7 first:mt-0">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("warranty.heading")}</h2>
          {product.warrantyMonths !== null ? (
            <p className="num text-sm font-semibold">{t("warranty.months", { months: product.warrantyMonths })}</p>
          ) : null}
          {product.warrantyTerms ? (
            <p className="mt-1 whitespace-pre-line text-sm">{product.warrantyTerms}</p>
          ) : null}
          <p className="mt-2 text-[12px] text-muted">{t("warranty.byManufacturer")}</p>
        </section>
      ) : null}
          </CardBox>
        ) : null}

        {/* Навигатор живёт внутри ящика: карта и маршрут раскрываются по нажатию, а не
            занимают пол-экрана у того, кто ещё не решил, идёт ли он. Это уточнение
            порядка DS, а не его отмена: блок остался, переехало место. */}
        {box("nearby") ? (
          <CardBox
            id="nearby"
            icon="pin"
            title={t("boxes.nearby")}
            note={t("boxes.placeCount", { count: places.length })}
            open={openBox === "nearby"}
          >
          {blockApplies(product.kind, "nearby") ? (
            <Nearby places={places} locale={locale} slug={product.slug} />
          ) : null}
          </CardBox>
        ) : null}

        {box("reviews") ? (
          <CardBox id="reviews" icon="star" title={t("boxes.reviews")} open={openBox === "reviews"}>
      {/* Блок 8 карточки (ТЗ WPP 10): отзывы и вопросы — после «где взять», до
          служебных разделов. Черновик их не показывает: снаружи его нет, а своей
          команде обсуждать нечего. */}
      {!draft ? <ReviewsSection productId={product.id} slug={product.slug} locale={locale} /> : null}
          </CardBox>
        ) : null}

        {box("ask") && first ? (
          <CardBox id="ask" icon="chat" title={t("boxes.ask")} open={openBox === "ask"}>
            <AskSeller companyId={first.companyId} locale={locale} />
          </CardBox>
        ) : null}

        {box("docs") ? (
          <CardBox id="docs" icon="doc" title={t("boxes.docs")} open={openBox === "docs"}>
      {/* Происхождение (ТЗ WPP 5, слайс FE): производитель, страна выпуска, сырьё и
          путь вещи. Это **заявление производителя**, а не наша проверка — так и сказано
          строкой внизу. Партии здесь нет: она принадлежит продавцу и печатается на
          упаковке (EY), а проверяется по метке (FA). */}
      {showOrigin ? (
        <section id="origin" className="mt-7 first:mt-0">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("origin.heading")}</h2>
          <ul className="flex flex-col gap-1 text-[13px]">
            {/* Хозяина паспорта здесь не печатаем: он уже назван в шапке со своим
                логотипом и ссылкой (правило CV «один факт — одно место»). Это поле —
                другое утверждение: кого изготовителем называет продавец. */}
            {product.manufacturerName ? (
              <li>{t("origin.manufacturer", { name: product.manufacturerName })}</li>
            ) : null}
            {product.originCountry ? (
              <li>{t("origin.country", { country: landName(product.originCountry) })}</li>
            ) : null}
          </ul>

          {materials.length > 0 ? (
            <div className="mt-3">
              <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("origin.materials")}</p>
              <ul className="mt-1 flex flex-col gap-1 text-[13px]">
                {materials.map((m, i) => (
                  <li key={`${m.material}-${i}`}>
                    <span className="font-medium">{m.material}</span>
                    {m.country ? <span className="text-muted"> · {landName(m.country)}</span> : null}
                    {m.supplier ? <span className="text-muted"> · {m.supplier}</span> : null}
                    {m.note ? <span className="block text-muted">{m.note}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {supplyChain.length > 0 ? (
            <div className="mt-3">
              <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("origin.chain")}</p>
              {/* Нумерованным списком: шаги идут в том порядке, в каком их завёл
                  продавец, — это маршрут, а не классификация. */}
              <ol className="mt-1 flex flex-col gap-1 text-[13px]">
                {supplyChain.map((step, i) => (
                  <li key={`${step.stage}-${i}`}>
                    <span className="num text-muted">{i + 1}.</span>{" "}
                    <span className="font-medium">{t(`origin.stage.${step.stage}`)}</span>
                    {step.country ? <span className="text-muted"> · {landName(step.country)}</span> : null}
                    {step.company ? <span className="text-muted"> · {step.company}</span> : null}
                    {step.note ? <span className="block text-muted">{step.note}</span> : null}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          <p className="mt-3 text-[12px] text-muted">{t("origin.note")}</p>
        </section>
      ) : null}
      {/* Экспортный контроль (ТЗ WPP 9.3, слайс EG). Это **объявление производителя**, а
          не наша проверка: платёжного шага с покупателем в проекте нет ни одного, и
          обещать «мы проверим ваш возраст» значило бы обещать то, чего мы не делаем.
          Пустого блока не рисуем (правило AA). */}
      {hasExportLimits(product) && blockApplies(product.kind, "exportControl") ? (
        <section className="mt-7 first:mt-0 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("export.heading")}</h2>
          <ul className="flex flex-col gap-2 text-[13px]">
            {product.exportClass === "DUAL_USE" ? <li className="font-semibold">{t("export.dualUse")}</li> : null}
            {product.exportCodes ? <li>{t("export.codes", { codes: product.exportCodes })}</li> : null}
            {product.exportBannedCountries.length > 0 ? (
              <li>{t("export.banned", { list: product.exportBannedCountries.join(", ") })}</li>
            ) : null}
            {product.exportReviewCountries.length > 0 ? (
              <li>{t("export.review", { list: product.exportReviewCountries.join(", ") })}</li>
            ) : null}
            {product.exportMinAge !== null ? <li>{t("export.age", { age: product.exportMinAge })}</li> : null}
            {product.exportRequiresLicense ? <li>{t("export.license")}</li> : null}
            {product.exportRequiresKyc ? <li>{t("export.kyc")}</li> : null}
            {product.exportRequiresEndUse ? <li>{t("export.endUse")}</li> : null}
            {product.exportNote ? <li className="text-muted">{product.exportNote}</li> : null}
          </ul>
          <p className="text-[12px] text-muted mt-3">{t("export.note")}</p>
        </section>
      ) : null}
      {/* Подтверждения экспертов (ТЗ WPP 5 «Подтверждения», слайс FD). Отозванное не
          показывается вовсе: это больше не утверждение эксперта. В смарт-контракт подпись
          не пишется — ни одной транзакции проект не отправлял (решение DH). */}
      {attestRows.length > 0 ? (
        <section className="mt-7 first:mt-0">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("attest.heading")}</h2>
          <ul className="flex flex-col gap-3">
            {attestRows.map((a) => (
              <li key={a.id} className="rounded-lg border border-hairline p-3">
                <div className="flex flex-wrap items-center gap-2">
                  {a.expert.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.expert.logoUrl} alt="" className="h-5 w-5 rounded-full object-cover" />
                  ) : null}
                  <Link href={`/${locale}/companies/${a.expert.id}`} className="text-sm font-semibold text-accent">
                    {a.expert.name}
                  </Link>
                  {a.expert.kind ? (
                    <span className="text-[11px] uppercase tracking-[0.12em] text-muted">
                      {tAttest(`kind.${a.expert.kind}`)}
                    </span>
                  ) : null}
                  {a.state !== "live" ? (
                    <span className="rounded-full bg-hairline/40 px-2 py-0.5 text-[11px] text-muted">
                      {tAttest(`state.${a.state}`)}
                    </span>
                  ) : null}
                </div>
                <p className="text-[13px] text-muted">
                  {t("attest.checked", { block: tf(`blocks.${a.block}`) })}
                </p>
                {a.scope ? <p className="text-[13px]">{a.scope}</p> : null}
                {a.expert.scope ? <p className="text-[12px] text-muted">{a.expert.scope}</p> : null}
                {a.docNumber ? (
                  <p className="text-[13px] text-muted num">{t("attest.docNumber", { value: a.docNumber })}</p>
                ) : null}
                <p className="text-[12px] text-muted">
                  {a.issuedAt ? t("attest.issuedAt", { date: a.issuedAt.toLocaleDateString(intlLocale(locale)) }) : ""}
                  {a.expiresAt
                    ? ` · ${t(a.state === "expired" ? "attest.expiredOn" : "attest.until", {
                        date: a.expiresAt.toLocaleDateString(intlLocale(locale)),
                      })}`
                    : ""}
                </p>
                {a.docUrl ? (
                  <a href={a.docUrl} target="_blank" rel="noopener noreferrer nofollow" className="text-[13px] text-accent">
                    {t("attest.docLink")}
                  </a>
                ) : null}
                {a.state === "stale" ? <p className="text-[12.5px] text-muted">{t("attest.staleHint")}</p> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-muted">{t("attest.footer")}</p>
        </section>
      ) : null}
      {/* Сертификация и таможня (ТЗ WPP 17, слайс EP). Истёкший знак **не скрываем**, а
          подписываем: скрытая бумага читалась бы как «её нет», а это факт, который
          покупатель вправе видеть (правило DF). */}
      {certificates.length > 0 || (product.hsCode && blockApplies(product.kind, "customs")) ? (
        <section className="mt-7 first:mt-0">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("certHeading")}</h2>
          {certificates.length > 0 ? (
            <ul className="flex flex-col gap-2 mb-3">
              {certificates.map((c) => {
                const expired = c.expiresOn ? new Date(c.expiresOn).getTime() < now.getTime() : false;
                return (
                  <li key={c.url} className="text-[13px]">
                    <span className="font-medium">{certMarkLabel(c.mark ?? "", c.markCustom)}</span>
                    {c.number ? <span className="text-muted"> · {c.number}</span> : null}
                    {c.issuedBy ? <span className="text-muted"> · {c.issuedBy}</span> : null}
                    {c.expiresOn ? (
                      <span className={expired ? "text-danger" : "text-muted"}>
                        {" · "}
                        {t(expired ? "certExpired" : "certUntil", {
                          date: new Date(c.expiresOn).toLocaleDateString(intlLocale(locale)),
                        })}
                      </span>
                    ) : null}
                    {c.countries && c.countries.length > 0 ? (
                      <span className="text-muted">
                        {" · "}
                        {c.countries.map((code) => landName(code)).join(", ")}
                      </span>
                    ) : null}
                    <span className="block">
                      <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-accent">
                        {t("openDocument")}
                      </a>
                      {c.linkUrl ? (
                        <>
                          {" · "}
                          <a href={c.linkUrl} target="_blank" rel="noopener noreferrer nofollow" className="text-accent">
                            {t("certRegistry")}
                          </a>
                        </>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {product.hsCode && blockApplies(product.kind, "customs") ? (
            <p className="text-[13px] text-muted num">{t("hsCode", { code: formatHsCode(product.hsCode) ?? product.hsCode })}</p>
          ) : null}
        </section>
      ) : null}
      {documents.length > 0 ? (
        <section className="mt-7 first:mt-0">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("documentsHeading")}</h2>
          <ul className="flex flex-col gap-2">
            {documents.map((d) => (
              <li key={d.url}>
                <a href={d.url} target="_blank" rel="noopener noreferrer" className="text-sm text-accent">
                  {d.label ?? t(`documentKind.${d.kind}`)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
          </CardBox>
        ) : null}

        {/* Служебное о паспорте (слайс FV): уровень, кто ведёт карточку, заявка
            производителя, жалоба и история. Покупателю это не говорит ничего, но двери
            заявки и жалобы — единственные снаружи, поэтому ящик, а не удаление. */}
        <CardBox id="service" icon="doc" title={t("boxes.service")} open={openBox === "service"}>
      {/*
        Служебное о паспорте (слайс FV): уровень полноты, кто ведёт карточку, готовность
        к токенизации, заявка производителя, права на медиа, жалоба и история правок.
        Всё это про **паспорт**, а не про вещь, и покупателю занятия по йоге не говорит
        ничего — но двери заявки и жалобы остаются единственными снаружи, поэтому
        сворачиваем, а не убираем.
      */}
      <ServiceBlock
        locale={locale}
        slug={product.slug}
        level={level.level}
        levelName={t(`level.name.${level.level}`)}
        owner={product.owner ? { id: product.owner.id, name: product.owner.displayName } : null}
        manufacturerName={product.manufacturerName}
        gtin={blockApplies(product.kind, "gtin") ? null : product.gtin}
        canClaim={!product.ownerCompanyId}
        mediaUrl={photos[0]?.url ?? product.videoUrl ?? null}
        codes={{
          trientesId: formatTrientesNo(product.trientesNo),
          tcc: productTccCode ? formatTcc(productTccCode) : null,
          gpc: productCodes?.gpc ?? null,
          unspsc: productCodes?.unspsc ?? null,
        }}
      >
      <div className="mt-5">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("tokenHeading")}</h2>
        {product.tokenChain && product.tokenAsset ? (
          <p className="text-sm">
            {t("tokenIssued", { chain: product.tokenChain, asset: product.tokenAsset })}
          </p>
        ) : readiness.ready ? (
          <p className="text-sm text-accent">{t("tokenReady")}</p>
        ) : (
          <div className="text-sm">
            <p className="text-muted mb-2">{t("tokenNotReady")}</p>
            <ul className="list-disc list-inside text-muted">
              {readiness.missing.map((m) => (
                <li key={m}>{t(`tokenMissing.${m}`)}</li>
              ))}
            </ul>
          </div>
        )}
        {/* Токен выпускает сеть, а не сайт: право собственности — это деньги. */}
        <p className="text-[11px] text-muted mt-3">{t("tokenNote")}</p>
      </div>

      <div className="mt-5">
        <ProductReportDialog
          productId={product.id}
          labels={{
            open: t("report.open"),
            title: t("report.title"),
            reason: {
              WRONG_DATA: t("report.reason.WRONG_DATA"),
              FAKE: t("report.reason.FAKE"),
              NOT_MINE: t("report.reason.NOT_MINE"),
              ILLEGAL: t("report.reason.ILLEGAL"),
              OTHER: t("report.reason.OTHER"),
            },
            commentLabel: t("report.comment"),
            send: t("report.send"),
            cancel: t("report.cancel"),
            sent: t("report.sent"),
            failed: t("report.failed"),
            errors: {
              comment_required: t("report.errors.comment_required"),
              too_soon: t("report.errors.too_soon"),
              not_found: t("report.errors.not_found"),
              captcha_required: t("report.errors.captcha"),
              captcha_invalid: t("report.errors.captcha"),
              captcha_too_fast: t("report.errors.captcha"),
            },
          }}
        />
      </div>

      {/* Блок 9 (ТЗ 10): история паспорта — предприятия и даты, без имён людей. */}
      <div className="mt-5"><PassportStory productId={product.id} /></div>

      </ServiceBlock>
        </CardBox>
      </BoxGroup>

      {/* Исход ИИ-проверки и кнопка снятия — только модератору очереди `products`
          (слайс DQ): `REVIEW` публикацию не держит, значит звонок обязан вести туда,
          где решение можно принять. */}
      <div className="mt-8">
        <AiModeratorBlock productId={product.id} />
        {/* Отзыв бесхозного паспорта объявляет платформа (слайс DV). */}
        <LifecycleModeratorBlock productId={product.id} />
      </div>

      {/* На телефоне главное действие закреплено внизу экрана (ТЗ 10). */}
      <BuyBar offer={first ? { ...first, productId: product.id } : null} action={action} />
    </main>
  );
}
