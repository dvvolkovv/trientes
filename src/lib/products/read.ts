/**
 * Чтение паспортов товара: каталог, страница, список предприятия. Правило видимости —
 * в одном месте (`VISIBLE_PRODUCT`), как `PUBLIC_COMPANY` у предприятий: своя копия
 * правила в проекте уже однажды отставала.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { memberProductIds } from "@/lib/products/member-read";
import { classWhere, codeQueryWhere, readTccMap } from "@/lib/classification/where";
import { formatTrientesNo, parseTccQuery, productTcc } from "@/lib/classification/tcc";
import { isProductCategory } from "@/lib/products/categories";
import { isProductKind } from "@/lib/products/kinds";
import { nameTokens, pickSimilar, type SimilarMatch } from "@/lib/products/similar";
import { productLifecycle } from "@/lib/products/lifecycle";
import { inheritProduct, overriddenFields, parseVariantValues, sortVariants } from "@/lib/products/variants";
import { FORMAT_AXIS, defaultFormatVariant, formatsOffered, type ProductFormat } from "@/lib/products/formats";
import { NO_FILTERS, type CatalogFilters } from "@/lib/products/filters";
import { scopeWhereCountry } from "@/lib/catalog/scope";
import { effectiveSellCountries } from "@/lib/export-control/rules";
import { kindsOfBranch, parseSectionKey, type CatalogBranch, type CatalogCombo } from "@/lib/catalog/tree";
import { OFFER_CURRENCIES, SELLABLE_OFFER } from "@/lib/products/offers-rules";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";

/**
 * Паспорт, который показываем снаружи: опубликован в облако, не снят надзором, не удалён,
 * не признан дублем. Правило одно на весь сайт — каталог, страницу, карту сайта, «где
 * взять», витрину, фильтр карты и места по пути, — как `PUBLIC_COMPANY` у предприятий:
 * своя копия правила в проекте уже однажды отставала (список локалей, уборка AU).
 *
 * `publishedAt` добавлен в слайсе DH: черновик видит только команда завёдшего
 * предприятия, и этим одним условием он исчезает снаружи везде сразу.
 */
export const VISIBLE_PRODUCT = {
  publishedAt: { not: null },
  suspendedAt: null,
  deletedAt: null,
  mergedIntoId: null,
} as const;

export const PRODUCT_PAGE_SIZE = 24;

export type CatalogCard = {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  kind: string;
  category: string;
  gtin: string | null;
  photoUrl: string | null;
  hasVideo: boolean;
  ownerName: string | null;
  /** Сколько вариантов у модели (ТЗ 12.1): карточка варианта в каталоге не стоит. */
  variantCount: number;
  /** Виды занятия (слайс DY), в порядке переключателя: «В студии · Онлайн». */
  formats: ProductFormat[];
  /** Вид по умолчанию: ссылка карточки ведёт прямо на него, без лишнего перехода. */
  defaultSlug: string | null;
  /**
   * Пометка жизненного цикла (ТЗ 12.3, слайс DV). Отозванный паспорт из каталога **не
   * убираем** — сведение об отзыве нужно именно тому, кто вещь ищет или уже купил, — но
   * молчать о нём в карточке нельзя.
   */
  lifecycle: "ACTIVE" | "RECALLED" | "DISCONTINUED" | "REPLACED";
  /** Направление справочника рубрик (слайс DX): карточка печатает путь, а не категорию. */
  rubricId: string | null;
  rubricStyleIds: string[];
  /** Номер позиции Trientes наружу (`TRP-0000042-7`) и код класса TCC (слайс JV). */
  trientesId: string;
  tcc: string | null;
};

type PhotoRow = { url?: unknown; label?: unknown };

/** Первое годное фото паспорта: адреса приходят из нашей же загрузки, но проверяем. */
export function firstPhotoUrl(photos: unknown): string | null {
  if (!Array.isArray(photos)) return null;
  for (const row of photos as PhotoRow[]) {
    const url = row && typeof row === "object" ? row.url : null;
    if (typeof url === "string" && url.startsWith("/uploads/")) return url;
  }
  return null;
}

export async function readCatalog(opts: {
  q?: string;
  category?: string;
  kind?: string;
  page?: number;
  /**
   * Варианты в списке. Публичный каталог их не показывает, а «продаю это» в мастере —
   * показывает: цена принадлежит варианту, и продавец подключается именно к нему. Имя
   * варианта собрано из имени модели и значений осей, поэтому строка сама говорит, какой
   * это размер.
   */
  includeVariants?: boolean;
  /**
   * Отбор по рубрике (слайс DX): раздел означает «все его направления», направление —
   * себя, стиль — паспорта направления с отмеченным стилем. Разрешает его чистая
   * `resolveRubricFilter`; выдуманный ключ отбором не считается (правило DC).
   */
  rubric?: { directionIds: string[]; styleId: string | null; fallbackCategory?: string } | null;
  /**
   * Отбор по виду, полям шаблона, языку, цене и кэшбэку (слайс EB). Разбирает его чистая
   * `parseCatalogFilters`: негодное значение сюда не доходит, то есть «без отбора» и
   * «набрали ерунду» для запроса одно и то же (правило DC).
   */
  filters?: CatalogFilters;
  /**
   * Где смотрим (слайс FW): код страны — «продают сюда», `null` — весь мир. Правило
   * одно и то же, что у `effectiveSellCountries` (EG): страны предложения, а пустой
   * список означает страну предприятия.
   */
  country?: string | null;
  /** Город внутри страны: он есть только там, где есть место — полка или точка занятия. */
  city?: string | null;
  /** Ветка «что ищете»: товары или услуги. Тип позиции из неё следует (слайс FW). */
  branch?: CatalogBranch | null;
  /** Раздел: `r:<рубрика>` или `c:<категория>` — один параметр, однозначный разбор. */
  section?: string | null;
  /** Начало кода класса Trientes (`?class=G01.001`, слайс JV); негодное — без отбора. */
  classCode?: string | null;
}): Promise<{ rows: CatalogCard[]; total: number; page: number; pages: number }> {
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const q = (opts.q ?? "").trim();
  const where: Prisma.ProductWhereInput = { ...VISIBLE_PRODUCT };
  if (opts.category && isProductCategory(opts.category)) where.category = opts.category;
  // Выдуманный тип — это «без отбора», а не пустой список: ссылку правят руками, и пустая
  // страница читалась бы как «таких позиций нет» (правило DC).
  if (opts.kind && isProductKind(opts.kind)) where.kind = opts.kind;
  // Ветка и раздел — ось «что ищете» слайса FW. Тип позиции из ветки следует, поэтому
  // отдельного отбора по типу на экране больше нет.
  if (opts.branch) where.kind = { in: kindsOfBranch(opts.branch) };
  const section = parseSectionKey(opts.section);
  if (section?.kind === "category") where.category = section.key;
  let sectionOr: Prisma.ProductWhereInput | null = null;
  if (opts.rubric) {
    // Пустой список направлений означает «ни одного», а не «все»: у раздела без
    // направлений паспортов нет (тот же разбор, что у фильтра товара на карте, BC).
    if (opts.rubric.fallbackCategory) {
      // Товарный раздел с группой каталога (слайс JR): его паспорта — и с рубрикой из
      // раздела, и без рубрики с этой группой. Через `AND`: `OR` занят поиском по слову.
      sectionOr = {
        OR: [
          { rubricId: { in: opts.rubric.directionIds } },
          { rubricId: null, category: opts.rubric.fallbackCategory, kind: { in: kindsOfBranch("goods") } },
        ],
      };
    } else {
      where.rubricId = { in: opts.rubric.directionIds };
    }
    if (opts.rubric.styleId) where.rubricStyleIds = { has: opts.rubric.styleId };
  }
  // Каталог показывает только модели: двенадцать размеров одной футболки двенадцатью
  // карточками — шум, а не каталог (слайс DT). Исключение — поиск по штрихкоду: у
  // варианта свой код, и сканер (BB-2) ищет именно его.
  // Набранное бывает кодом: штрихкодом, номером позиции Trientes или кодом класса (JV).
  const coded = q ? await codeQueryWhere(q) : null;
  if (!coded?.exact && !opts.includeVariants) where.parentId = null;
  // Отбор слайса EB. Условия складываются в `AND`, потому что `OR` в этом же `where`
  // уже занят поиском по слову: второй `OR` перезаписал бы первый (та же ловушка, о
  // которой предупреждает `LIVE_CARD_COMPANY`).
  const f = opts.filters ?? NO_FILTERS;
  const and: Prisma.ProductWhereInput[] = sectionOr ? [sectionOr] : [];
  const classPrefix = parseTccQuery(opts.classCode ?? null);
  if (classPrefix) and.push(await classWhere(classPrefix));
  if (coded) and.push(coded.where);
  const liveVariant = { deletedAt: null, suspendedAt: null, publishedAt: { not: null } } as const;
  if (f.format) {
    // Вид — значение заповедной оси в `variantValues` (слайс DY), то есть jsonb: отбор
    // идёт containment'ом по частичному объекту, а не разбором строки в коде. Совпасть
    // может сама строка (когда смотрим на вид) или любой живой вид модели.
    const hasFormat = { array_contains: [{ key: FORMAT_AXIS, value: f.format }] };
    and.push({ OR: [{ variantValues: hasFormat }, { variants: { some: { ...liveVariant, variantValues: hasFormat } } }] });
  }
  for (const attr of f.attrs) {
    // Характеристики вид наследует от ядра (слайс DT), поэтому совпадение у ядра
    // засчитывается всем его видам; переопределённое значение вида — тоже совпадение.
    const hasAttr = { array_contains: [{ key: attr.key, value: attr.value }] };
    and.push({ OR: [{ attributes: hasAttr }, { variants: { some: { ...liveVariant, attributes: hasAttr } } }] });
  }
  if (f.language) where.language = f.language;
  if (f.priceMax !== null && f.priceCurrency) {
    // Цена принадлежит предложению продавца, а предложение висит на ядре или на виде.
    // Считаем только то, чем **можно** торговать: снятое надзором предприятие и
    // остановленное отзывом партии предложение ценой каталога не являются.
    const offer: Prisma.ProductOfferWhereInput = {
      ...SELLABLE_OFFER,
      company: { ...PUBLIC_COMPANY },
      currency: f.priceCurrency,
      price: { lte: f.priceMax },
    };
    and.push({ OR: [{ offers: { some: offer } }, { variants: { some: { ...liveVariant, offers: { some: offer } } } }] });
  }
  if (opts.country) {
    // «Продают сюда» — живое предложение, объявившее эту страну (или предприятие этой
    // страны при пустом списке, правило EG). Паспорт без единого предложения в страновом
    // отборе не показывается вовсе: «карточка мира без продавца» — это весь мир, и
    // страница честно зовёт туда ссылкой «ещё N по всему миру».
    const offer: Prisma.ProductOfferWhereInput = {
      ...SELLABLE_OFFER,
      company: { ...PUBLIC_COMPANY },
      ...scopeWhereCountry(opts.country),
    };
    if (opts.city) {
      // Город есть только там, где есть место: своя одобренная точка продавца. Онлайн и
      // видеокурс города не имеют вовсе — у них его и не спрашивают.
      offer.company = {
        ...PUBLIC_COMPANY,
        points: { some: { city: opts.city, status: "APPROVED", suspendedAt: null, deletedAt: null } },
      };
    }
    and.push({ OR: [{ offers: { some: offer } }, { variants: { some: { ...liveVariant, offers: { some: offer } } } }] });
  }
  if (f.cashbackOnly) {
    // Ставка предложения или базовая ставка предприятия. Ставку **категории** (BD) этот
    // отбор не видит: она зависит от категории самого паспорта, а вложенное условие
    // внешнюю строку не читает, — то есть найденное это нижняя граница (правило BL).
    const offer: Prisma.ProductOfferWhereInput = {
      ...SELLABLE_OFFER,
      company: { ...PUBLIC_COMPANY },
      OR: [{ cashbackPercent: { not: null } }, { company: { cashbackBasePercent: { not: null } } }],
    };
    and.push({ OR: [{ offers: { some: offer } }, { variants: { some: { ...liveVariant, offers: { some: offer } } } }] });
  }
  if (and.length) where.AND = and;
  if (q && !coded) {
    // Набранное-код уже стоит точным условием выше: у кода нет «похожих», и частичное
    // совпадение показало бы чужой товар.
    where.OR = [
          { name: { contains: q, mode: "insensitive" } },
          { brand: { contains: q, mode: "insensitive" } },
          { manufacturerName: { contains: q, mode: "insensitive" } },
        ];
  }

  const [total, rows] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }],
      skip: (page - 1) * PRODUCT_PAGE_SIZE,
      take: PRODUCT_PAGE_SIZE,
      select: {
        id: true,
        slug: true,
        trientesNo: true,
        name: true,
        brand: true,
        kind: true,
        category: true,
        gtin: true,
        photos: true,
        videoUrl: true,
        recallActiveAt: true,
        discontinuedAt: true,
        replacedByProductId: true,
        rubricId: true,
        rubricStyleIds: true,
        ownerCompany: { select: { displayName: true, status: true, suspendedAt: true, deletedAt: true } },
        _count: { select: { variants: { where: { deletedAt: null, suspendedAt: null } } } },
        // Виды модели нужны карточке каталога: ТЗ требует выводить паспорт **одной**
        // карточкой с переключателем, а не тремя позициями, и ссылка ведёт сразу на вид
        // по умолчанию — иначе каждый вход в карточку стоил бы лишнего перехода.
        variants: {
          where: { deletedAt: null, suspendedAt: null },
          select: { slug: true, variantValues: true, publishedAt: true },
        },
      },
    }),
  ]);
  const tccMap = rows.length ? await readTccMap() : new Map();

  return {
    total,
    page,
    pages: Math.max(1, Math.ceil(total / PRODUCT_PAGE_SIZE)),
    rows: rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      brand: r.brand,
      kind: r.kind,
      category: r.category,
      gtin: r.gtin,
      photoUrl: firstPhotoUrl(r.photos),
      hasVideo: Boolean(r.videoUrl),
      variantCount: r._count.variants,
      formats: formatsOffered(r.variants.map((v) => ({ values: parseVariantValues(v.variantValues) }))),
      defaultSlug:
        defaultFormatVariant(
          r.variants.map((v) => ({
            slug: v.slug,
            values: parseVariantValues(v.variantValues),
            published: v.publishedAt !== null,
          })),
        )?.slug ?? null,
      rubricId: r.rubricId,
      rubricStyleIds: r.rubricStyleIds,
      trientesId: formatTrientesNo(r.trientesNo),
      tcc: productTcc(r.rubricId, r.rubricStyleIds, r.category, tccMap),
      // Правило одно и чистое: своя копия порядка тяжести разошлась бы со страницей.
      lifecycle: productLifecycle({
        suspendedAt: null,
        recallActiveAt: r.recallActiveAt,
        discontinuedAt: r.discontinuedAt,
        replacedByProductId: r.replacedByProductId,
      }) as CatalogCard["lifecycle"],
      // Производителя называем только живого: снятое надзором предприятие не светится
      // нигде, и паспорт — не исключение.
      ownerName:
        r.ownerCompany && r.ownerCompany.status === "APPROVED" && !r.ownerCompany.suspendedAt && !r.ownerCompany.deletedAt
          ? r.ownerCompany.displayName
          : null,
    })),
  };
}

/**
 * Свод уровней «что ищете» (слайс FW): сколько позиций у каждой пары «тип × категория ×
 * направление» при нынешнем отборе. **Один запрос на всю лестницу**, а не запрос на
 * плитку: запрос на строку — ровно тот дефект производительности, который живой прогон
 * нашёл в AD. Числа по веткам, разделам и направлениям сводит чистый `catalog/tree.ts`.
 */
export async function readCatalogCombos(opts: {
  country?: string | null;
  city?: string | null;
  q?: string;
  branch?: CatalogBranch | null;
}): Promise<CatalogCombo[]> {
  const where: Prisma.ProductWhereInput = { ...VISIBLE_PRODUCT, parentId: null };
  const and: Prisma.ProductWhereInput[] = [];
  if (opts.country) {
    const offer: Prisma.ProductOfferWhereInput = {
      ...SELLABLE_OFFER,
      company: opts.city
        ? { ...PUBLIC_COMPANY, points: { some: { city: opts.city, status: "APPROVED", suspendedAt: null, deletedAt: null } } }
        : { ...PUBLIC_COMPANY },
      ...scopeWhereCountry(opts.country),
    };
    const liveVariant = { deletedAt: null, suspendedAt: null, publishedAt: { not: null } } as const;
    and.push({ OR: [{ offers: { some: offer } }, { variants: { some: { ...liveVariant, offers: { some: offer } } } }] });
  }
  const q = (opts.q ?? "").trim();
  if (q) {
    const coded = await codeQueryWhere(q);
    and.push(
      coded
        ? coded.where
        : {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { brand: { contains: q, mode: "insensitive" } },
              { manufacturerName: { contains: q, mode: "insensitive" } },
            ],
          },
    );
  }
  if (and.length) where.AND = and;
  const rows = await prisma.product.groupBy({
    by: ["kind", "category", "rubricId"],
    where,
    _count: { _all: true },
  });
  return rows.map((r) => ({
    kind: r.kind as string,
    category: r.category as string,
    rubricId: r.rubricId,
    count: r._count._all,
  }));
}

/**
 * Какие стили направления встречаются при нынешнем отборе. Стили лежат массивом
 * (`rubricStyleIds`), а по массиву `groupBy` не считает — поэтому их сводим в памяти по
 * позициям одного направления: их немного по построению.
 */
export async function readStyleCounts(opts: {
  directionIds: readonly string[];
  country?: string | null;
  city?: string | null;
}): Promise<Map<string, number>> {
  if (!opts.directionIds.length) return new Map();
  const where: Prisma.ProductWhereInput = { ...VISIBLE_PRODUCT, parentId: null, rubricId: { in: [...opts.directionIds] } };
  if (opts.country) {
    const offer: Prisma.ProductOfferWhereInput = {
      ...SELLABLE_OFFER,
      company: opts.city
        ? { ...PUBLIC_COMPANY, points: { some: { city: opts.city, status: "APPROVED", suspendedAt: null, deletedAt: null } } }
        : { ...PUBLIC_COMPANY },
      ...scopeWhereCountry(opts.country),
    };
    const liveVariant = { deletedAt: null, suspendedAt: null, publishedAt: { not: null } } as const;
    where.AND = [{ OR: [{ offers: { some: offer } }, { variants: { some: { ...liveVariant, offers: { some: offer } } } }] }];
  }
  const rows = await prisma.product.findMany({ where, select: { rubricStyleIds: true } });
  const sums = new Map<string, number>();
  for (const r of rows) for (const id of r.rubricStyleIds) sums.set(id, (sums.get(id) ?? 0) + 1);
  return sums;
}

/** Города, где у продавцов этой страны есть одобренные точки. Пустых не предлагаем (BI). */
export async function readScopeCities(country: string): Promise<string[]> {
  const rows = await prisma.companyPoint.findMany({
    where: {
      status: "APPROVED",
      suspendedAt: null,
      deletedAt: null,
      city: { not: null },
      OR: [{ countryCode: country }, { company: { countryCode: country } }],
      company: { ...PUBLIC_COMPANY },
    },
    select: { city: true },
    distinct: ["city"],
    take: 60,
  });
  return rows.map((r) => (r.city ?? "").trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
}

/**
 * Значения, которые в каталоге **есть**: языки паспортов и валюты живых предложений.
 * Пустой выбор в фильтре — обманка (правило BI), а своего списка языков мы не держим
 * вовсе: в мире их больше, чем наших двенадцати локалей, и чешская студия иначе не могла
 * бы сказать, на каком языке ведёт занятие.
 */
export async function readCatalogFacets(): Promise<{ languages: string[]; currencies: string[]; countries: string[] }> {
  const [langs, currencies, offers] = await Promise.all([
    prisma.product.groupBy({ by: ["language"], where: { ...VISIBLE_PRODUCT, parentId: null }, _count: true }),
    prisma.productOffer.groupBy({
      by: ["currency"],
      where: { ...SELLABLE_OFFER, company: { ...PUBLIC_COMPANY }, product: { ...VISIBLE_PRODUCT } },
      _count: true,
    }),
    // Страны выбора — те, куда продавцы объявили продажу (плюс страна самого предприятия
    // при пустом списке, правило EG). Массив `sellCountries` не умеет `groupBy`, поэтому
    // сводим в памяти по верхней тысяче живых предложений: страна, которой в списке нет,
    // всё равно отдала бы пустой экран, а пустой выбор — обманка (правило BI).
    prisma.productOffer.findMany({
      where: { ...SELLABLE_OFFER, company: { ...PUBLIC_COMPANY }, product: { ...VISIBLE_PRODUCT } },
      select: { sellCountries: true, company: { select: { countryCode: true, country: true } } },
      take: 1000,
    }),
  ]);
  const countries = new Set<string>();
  for (const o of offers) {
    const list = effectiveSellCountries({ sellCountries: o.sellCountries }, o.company);
    for (const c of list) countries.add(c);
  }
  return {
    countries: [...countries].sort(),
    languages: langs.map((l) => l.language).filter(Boolean).sort(),
    // Валюта, которой в списке цен нет, в выбор не идёт: отбор её всё равно не примет
    // (правило DC), а предложенный и ничего не делающий выбор — обманка (правило BI).
    // Поймано живым прогоном: в базе лежала строка с валютой вне списка.
    currencies: currencies
      .map((c) => c.currency)
      .filter((c): c is string => Boolean(c) && (OFFER_CURRENCIES as readonly string[]).includes(c))
      .sort(),
  };
}

export type ProductDetail = NonNullable<Awaited<ReturnType<typeof readProductBySlug>>>;

/**
 * Паспорт по адресу. Удалённый не отдаётся вовсе; снятый надзором отдаётся со своей
 * пометкой (страница сама решает, что показать), а слитый — чтобы страница отправила
 * на главный паспорт 308-м.
 */
export async function readProductBySlug(slug: string) {
  const product = await prisma.product.findFirst({
    where: { slug, deletedAt: null },
    select: {
      id: true,
      slug: true,
      trientesNo: true,
      gtin: true,
      name: true,
      brand: true,
      manufacturerName: true,
      kind: true,
      category: true,
      language: true,
      description: true,
      usage: true,
      ingredients: true,
      attributes: true,
      photos: true,
      videoUrl: true,
      documents: true,
      // Экспортный контроль (слайс EG, ТЗ WPP 9.3): покупателю показываются ограничения,
      // которые объявил производитель. Пустого блока на странице не бывает.
      // Группы ограничений (слайс EH): по ним считаются возрастная заслонка и калитка
      // лицензии, и они же показываются покупателю строкой.
      restrictions: true,
      // Гарантия производителя (ТЗ WPP 12.6, слайс EJ): её показывает своим разделом
      // карточка покупателя, а вариант наследует её от модели (`inheritProduct`).
      warrantyMonths: true,
      warrantyTerms: true,
      // Ставка рекомендателю (слайс GI): умолчание владельца паспорта, наследуемое
      // продавцами. Карточка считает действующую вместе со ставкой предложения.
      referralPercent: true,
      // Таможня (ТЗ WPP 17, слайс EP): код HS и страна происхождения — факты о вещи, и
      // покупатель вправе их видеть.
      hsCode: true,
      originCountry: true,
      // Ссылки бренда (ТЗ WPP 23.2, слайс ET): куда идти за брендом.
      brandWebsite: true,
      socials: true,
      // Размерная сетка (ТЗ WPP 17, слайс FB) — заявление продавца о соответствии
      // размеров; колонку покупателя узнаёт карточка по выбранной им стране.
      sizeChart: true,
      // Происхождение (ТЗ WPP 5, слайс FE): сырьё и цепочка поставки — факты о вещи,
      // которые покупатель вправе видеть своим разделом карточки.
      materials: true,
      supplyChain: true,
      exportClass: true,
      exportCodes: true,
      exportBannedCountries: true,
      exportReviewCountries: true,
      exportMinAge: true,
      exportRequiresLicense: true,
      exportRequiresKyc: true,
      exportRequiresEndUse: true,
      exportNote: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      publishedAt: true,
      suspendedAt: true,
      mergedIntoId: true,
      // Жизненный цикл (ТЗ 12.3, слайс DV): снято с производства, заменено новой моделью,
      // отозвана партия. Снятие с производства торговлю не гасит — страница просто
      // говорит о нём; отзыв гасит и несёт инструкцию покупателю.
      discontinuedAt: true,
      discontinuedNote: true,
      replacedByProductId: true,
      recallActiveAt: true,
      replacedBy: { select: { slug: true, name: true, publishedAt: true } },
      recalls: {
        where: { liftedAt: null },
        orderBy: { createdAt: "desc" as const },
        take: 1,
        select: { id: true, mode: true, scope: true, batches: true, batchCodes: true, reason: true, instruction: true, createdAt: true },
      },
      // Рубрика (слайс DX): путь печатается в хлебных крошках, а шаблон направления
      // даёт подписи характеристикам, которых нет ни в типе, ни в категории.
      rubricId: true,
      rubricStyleIds: true,
      tokenChain: true,
      tokenAsset: true,
      parentId: true,
      variantValues: true,
      createdAt: true,
      updatedAt: true,
      mergedInto: { select: { slug: true } },
      // Модель варианта: из неё берутся общие поля при чтении — записанные в строку
      // варианта они замерли бы на дне заведения (слайс DT, разбор AP).
      parent: {
        select: {
          id: true,
          slug: true,
          name: true,
          // Отзыв объявляется на паспорт и каскадит на варианты (слайс DV), а строка
          // лежит у модели: без неё страница варианта молчала бы об отзыве, хотя
          // торговля им уже остановлена.
          recalls: {
            where: { liftedAt: null },
            orderBy: { createdAt: "desc" as const },
            take: 1,
            select: { id: true, mode: true, scope: true, batches: true, batchCodes: true, reason: true, instruction: true, createdAt: true },
          },
          brand: true,
          manufacturerName: true,
          description: true,
          usage: true,
          ingredients: true,
          attributes: true,
          photos: true,
          videoUrl: true,
          documents: true,
          brandWebsite: true,
          socials: true,
          // Сетка принадлежит модели: у футболки размера M сетка модели (слайс FB).
          sizeChart: true,
          // Происхождение тоже принадлежит модели: страна выпуска и сырьё у размеров
          // одной футболки общие (слайс FE).
          originCountry: true,
          materials: true,
          supplyChain: true,
        },
      },
      variants: {
        where: { deletedAt: null, suspendedAt: null },
        select: { id: true, slug: true, name: true, gtin: true, variantValues: true, publishedAt: true },
      },
      ownerCompany: {
        select: { id: true, displayName: true, logoUrl: true, status: true, suspendedAt: true, deletedAt: true },
      },
    },
  });
  if (!product) return null;
  const values = parseVariantValues(product.variantValues);
  // Общие поля модели и значения осей поверх характеристик — одним правилом на всю
  // страницу: вторая копия наследования разошлась бы с первой (урок BX).
  const effective = inheritProduct(product, product.parent, values);
  // Что вид переопределил у ядра — считается **до** наследования: после него своё и
  // родительское значение уже не различить (критерий приёмки 4 ТЗ, слайс DY).
  const overridden = overriddenFields(product, product.parent);
  const owner =
    product.ownerCompany &&
    product.ownerCompany.status === "APPROVED" &&
    !product.ownerCompany.suspendedAt &&
    !product.ownerCompany.deletedAt
      ? product.ownerCompany
      : null;
  // Братья по модели — чипы переключателя: у варианта это соседи, у модели её варианты.
  const family = product.parentId
    ? await prisma.product.findMany({
        where: { parentId: product.parentId, deletedAt: null, suspendedAt: null },
        select: { id: true, slug: true, name: true, gtin: true, variantValues: true, publishedAt: true },
      })
    : product.variants;
  return {
    ...effective,
    owner,
    overridden,
    variantValues: values,
    family: sortVariants(
      family.map((v) => ({
        id: v.id,
        slug: v.slug,
        name: v.name,
        gtin: v.gtin,
        published: v.publishedAt !== null,
        values: parseVariantValues(v.variantValues),
      })),
    ),
  };
}

export async function readProductById(id: string) {
  return prisma.product.findFirst({ where: { id, deletedAt: null } });
}

/** Паспорта, к которым предприятие прикасалось: свои заведённые и свои правленные. */
export async function readCompanyProducts(companyId: string, take = 100) {
  const [touched, joined] = await Promise.all([
    prisma.productEdit.findMany({
      where: { companyId },
      distinct: ["productId"],
      orderBy: { createdAt: "desc" },
      select: { productId: true },
      take,
    }),
    // Паспорта, к которым предприятие подключено участником (слайс ED): без этой строки
    // приглашённый не добрался бы до паспорта из своего кабинета вовсе.
    memberProductIds(companyId, take),
  ]);
  const ids = new Set<string>([...touched.map((t) => t.productId), ...joined]);
  const rows = await prisma.product.findMany({
    where: {
      deletedAt: null,
      OR: [
        { createdByCompanyId: companyId },
        { ownerCompanyId: companyId },
        { id: { in: [...ids] } },
        // Паспорт, к которому предприятие подключило своё предложение (слайс EL). Без
        // этой строки продавец чужого паспорта не видел его в кабинете вовсе — ни цены,
        // ни остатка, ни аналитики своего предложения, которую ТЗ 12.8 ему обещает
        // (наблюдение живого прогона DV: «об отзыве он узнаёт только из уведомления»).
        { offers: { some: { companyId } } },
      ],
    },
    orderBy: { updatedAt: "desc" },
    take,
    select: {
      id: true,
      slug: true,
      name: true,
      brand: true,
      kind: true,
      category: true,
      gtin: true,
      photos: true,
      ownerCompanyId: true,
      publishedAt: true,
      suspendedAt: true,
      mergedIntoId: true,
      // Жизненный цикл (слайс DV): продавцу надо видеть в списке, что вещь отозвана, —
      // иначе он ищет пропавшую цену на витрине и не находит причины.
      recallActiveAt: true,
      discontinuedAt: true,
      parentId: true,
      variantValues: true,
      updatedAt: true,
      parent: { select: { slug: true, name: true, photos: true } },
      _count: { select: { variants: true } },
    },
  });
  return rows.map((r) => ({
    ...r,
    // Фото у варианта обычно своего нет — у двенадцати размеров одна фотография.
    photoUrl: firstPhotoUrl(r.photos) ?? firstPhotoUrl(r.parent?.photos),
    values: parseVariantValues(r.variantValues),
  }));
}

/** История правок паспорта — читается рассказом, поэтому с автором и предприятием. */
export async function readProductHistory(productId: string, take = 50) {
  return prisma.productEdit.findMany({
    where: { productId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      field: true,
      before: true,
      after: true,
      revertOfId: true,
      createdAt: true,
      company: { select: { id: true, displayName: true } },
      user: { select: { id: true, username: true, name: true } },
    },
  });
}

/** Предложения правок, ждущие хозяина паспорта. */
export async function readPendingRevisions(productId: string) {
  return prisma.productRevision.findMany({
    where: { productId, status: "PENDING" },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      patch: true,
      createdAt: true,
      company: { select: { id: true, displayName: true } },
      user: { select: { id: true, username: true, name: true } },
    },
  });
}

/**
 * Похожие паспорта по имени — для окна публикации (ТЗ WPP 9.1). Выборка только сужает
 * круг: отбор и порядок считает чистая `pickSimilar`, а не база, потому что «Чай зелёный»
 * и «Зелёный чай» для `LIKE` разные строки.
 *
 * Черновики сюда не попадают (`VISIBLE_PRODUCT`): предлагать подключиться к странице,
 * которой человек не видит, значило бы вести его в 404.
 */
export async function findSimilarProducts(target: {
  name: string;
  brand?: string | null;
  excludeId?: string | null;
}): Promise<SimilarMatch[]> {
  const tokens = nameTokens(target.name).sort((a, b) => b.length - a.length).slice(0, 3);
  if (tokens.length === 0) return [];
  const candidates = await prisma.product.findMany({
    where: {
      ...VISIBLE_PRODUCT,
      // Свои же варианты похожими не считаются: они повторяют имя модели по построению,
      // и список «похожих» заполнился бы ими (слайс DT).
      parentId: null,
      OR: tokens.map((token) => ({ name: { contains: token, mode: "insensitive" as const } })),
    },
    orderBy: { updatedAt: "desc" },
    take: 60,
    select: { id: true, slug: true, name: true, brand: true, kind: true },
  });
  return pickSimilar(candidates, target);
}
