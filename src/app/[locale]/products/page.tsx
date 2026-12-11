import { attrOptionLabel, attrUnitLabel } from "@/lib/products/attr-label";
import Link from "next/link";
import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { PRODUCT_KINDS, kindSpec } from "@/lib/products/kinds";
import { readCatalog, readCatalogFacets } from "@/lib/products/read";
import { ProductBarcodeSearch } from "@/components/product/barcode-search";
import { ProductCardView } from "@/components/product/card-view";
import { readReviewSummaries } from "@/lib/reviews/read";
import { readRubricTree } from "@/lib/rubrics/read";
import {
  findRubricById,
  findRubricBySlug,
  pathOf,
  resolveRubricFilter,
  rubricFields,
  rubricName,
} from "@/lib/rubrics/tree";
import { FORMAT_ORDER } from "@/lib/products/formats";
import {
  ATTR_PARAM_PREFIX,
  catalogTemplateFields,
  hasAnyFilter,
  parseCatalogFilters,
  priceNeedsCurrency,
} from "@/lib/products/filters";

export const dynamic = "force-dynamic";

const SITE = "https://trientes.org";

/**
 * Параметры открытые: слайс EB добавил `format`, `lang`, `priceMax`, `cur`, `cashback` и
 * поля шаблона приставкой `attr.` — перечислять каждое поле в типе означало бы править
 * его при каждом новом поле справочника.
 */
type SearchParams = Record<string, string | string[] | undefined>;

function one(raw: string | string[] | undefined): string {
  return (Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "")).trim();
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "products" });
  return {
    // Абсолютный заголовок: корневой шаблон иначе дописал бы «· Trientes» второй раз.
    title: { absolute: `${t("title")} · Trientes` },
    description: t("subtitle"),
    alternates: {
      canonical: `${SITE}/${locale}/products`,
      languages: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, `${SITE}/${l}/products`])),
    },
  };
}

export default async function ProductCatalog({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("products");

  const q = one(sp.q);
  const category = one(sp.category);
  const kind = one(sp.kind);
  const rubricSlug = one(sp.rubric);
  // Дерево читается всегда: по нему же собираются подписи путей в карточках.
  const rubricTree = await readRubricTree();
  const rubricFilter = rubricSlug ? resolveRubricFilter(rubricTree, rubricSlug) : null;

  // Фильтры шаблона (ТЗ: «плюс фильтры шаблона — уровень, язык, цена, кэшбэк») берутся
  // из того самого шаблона, которым спрашивают продавца. Направление даёт свои поля;
  // раздел — нет: у двух его направлений шаблоны разные, и общий фильтр был бы ложью.
  const picked = rubricSlug ? findRubricBySlug(rubricTree, rubricSlug) : null;
  const direction =
    picked?.level === "DIRECTION" ? picked : picked?.level === "STYLE" ? findRubricById(rubricTree, picked.parentId) : null;
  const formatRaw = one(sp.format);
  const templateFields = catalogTemplateFields({
    kind,
    format: FORMAT_ORDER.find((f) => f === formatRaw) ?? null,
    category: category || direction?.categoryKey || null,
    rubricFields: direction ? rubricFields(direction) : [],
  });
  const filters = parseCatalogFilters(sp, templateFields);
  const needCurrency = priceNeedsCurrency(sp);
  const facets = await readCatalogFacets();

  const { rows, total, page, pages } = await readCatalog({
    q,
    category,
    kind,
    rubric: rubricFilter,
    filters,
    page: Number(one(sp.page) || "1"),
  });
  // Средние оценки — одним запросом на страницу, а не на карточку: запрос на строку это
  // ровно тот дефект производительности, который живой прогон нашёл в AD.
  const ratings = await readReviewSummaries(rows.map((r) => r.id));

  // Ссылка строится из **всех** набранных параметров, а не из перечисленных руками:
  // иначе нажатие на вид молча сбрасывало бы поля шаблона, которые человек уже выбрал.
  const query = (next: Record<string, string | number | null>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (k === "page") continue;
      const value = one(v);
      if (value) u.set(k, value);
    }
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") u.delete(k);
      else u.set(k, String(v));
    }
    const text = u.toString();
    return text ? `?${text}` : "?";
  };

  const languageLabel = (code: string) => {
    try {
      // Названия языков знает платформа: своя таблица отстала бы в тот же месяц, когда
      // паспорт заведут на языке, которого нет среди наших локалей (разбор BN о поясах).
      return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
    } catch {
      return code;
    }
  };

  const PILL = "min-h-11 px-3 py-2 rounded-md border text-sm flex items-center";
  const FIELD = "min-w-0 max-w-full flex-1 basis-32 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";

  return (
    <main className="max-w-[1100px] mx-auto px-4 md:px-12 py-12">
      <header className="mb-8">
        <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-2">{t("kicker")}</div>
        <h1 className="text-[36px] md:text-[44px] font-bold tracking-[-0.03em] mb-2">{t("title")}</h1>
        <p className="text-muted">{t("subtitle")}</p>
      </header>

      {/* Вид — отбор «сразу на входе» (ТЗ): три плитки, а не строка в выпадающем списке.
          Слово «рядом» на плитке не пишем: координат человека мы не храним (решение BG),
          расстояние считает его же телефон на странице позиции (слайс DS). */}
      <div className="mb-2 flex flex-wrap gap-2">
        <Link
          href={query({ format: null, page: null })}
          className={`${PILL} ${filters.format ? "border-hairline text-muted" : "border-accent bg-accent text-accent-foreground font-medium"}`}
        >
          {t("filters.allFormats")}
        </Link>
        {FORMAT_ORDER.map((f) => (
          <Link
            key={f}
            href={query({ format: filters.format === f ? null : f, page: null })}
            className={`${PILL} ${filters.format === f ? "border-accent bg-accent text-accent-foreground font-medium" : "border-hairline"}`}
          >
            {t(`format.${f}`)}
          </Link>
        ))}
      </div>
      <p className="text-[11px] text-muted mb-6">
        {filters.format === "onsite" ? t("filters.onsiteNote") : t("filters.formatNote")}
      </p>

      <form action="" method="get" className="flex flex-wrap gap-2 mb-3">
        <input
          name="q"
          defaultValue={q}
          placeholder={t("searchPlaceholder")}
          className="flex-1 min-w-0 basis-40 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm"
        />
        <select
          name="kind"
          defaultValue={kind}
          className="min-w-0 max-w-full flex-1 basis-32 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm"
        >
          <option value="">{t("allKinds")}</option>
          {PRODUCT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`kind.${k}`)}
            </option>
          ))}
        </select>
        <select
          name="category"
          defaultValue={category}
          className="min-w-0 max-w-full flex-1 basis-32 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm"
        >
          <option value="">{t("allCategories")}</option>
          {PRODUCT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`category.${c}`)}
            </option>
          ))}
        </select>
        {/* Рубрика — третий отбор каталога (слайс DX): раздел берёт все свои
            направления, направление — себя, стиль — паспорта с отмеченным стилем. */}
        {rubricTree.length ? (
          <select
            name="rubric"
            defaultValue={rubricSlug}
            className="min-w-0 max-w-full flex-1 basis-32 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm"
          >
            <option value="">{t("allRubrics")}</option>
            {rubricTree.map((section) => (
              <optgroup key={section.id} label={rubricName(section.names, locale)}>
                <option value={section.slug}>{rubricName(section.names, locale)}</option>
                {section.children.map((direction) => (
                  <option key={direction.id} value={direction.slug}>
                    {"\u00a0\u00a0"}
                    {rubricName(direction.names, locale)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        ) : null}
        {/* Вид выбран плитками выше — форма несёт его скрытым полем, иначе поиск по слову
            молча сбрасывал бы отбор, который человек уже сделал. */}
        {filters.format ? <input type="hidden" name="format" value={filters.format} /> : null}

        {/* Поля шаблона: фильтром годится только закрытый список — «средний уровень»
            продавец напишет двадцатью написаниями (разбор в `products/filters.ts`). */}
        {templateFields.map((field) => (
          <select
            key={field.key}
            name={`${ATTR_PARAM_PREFIX}${field.key}`}
            defaultValue={filters.attrs.find((a) => a.key === field.key)?.value ?? ""}
            className={FIELD}
            aria-label={field.label ?? t(`attr.${field.key}`)}
          >
            <option value="">{field.label ?? t(`attr.${field.key}`)}</option>
            {(field.options ?? []).map((o) => (
              <option key={o} value={o}>
                {field.label ? o : attrOptionLabel(t, field.key, o)}
              </option>
            ))}
          </select>
        ))}

        {/* Языки и валюты — те, что в каталоге есть: пустой выбор это обманка (BI). */}
        {facets.languages.length > 1 ? (
          <select name="lang" defaultValue={filters.language ?? ""} className={FIELD} aria-label={t("filters.language")}>
            <option value="">{t("filters.anyLanguage")}</option>
            {facets.languages.map((code) => (
              <option key={code} value={code}>
                {languageLabel(code)}
              </option>
            ))}
          </select>
        ) : null}

        {facets.currencies.length ? (
          <>
            <input
              name="priceMax"
              defaultValue={one(sp.priceMax)}
              inputMode="decimal"
              placeholder={t("filters.priceMax")}
              aria-label={t("filters.priceMax")}
              className="min-w-0 basis-24 flex-1 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm"
            />
            <select name="cur" defaultValue={filters.priceCurrency ?? ""} className={FIELD} aria-label={t("filters.currency")}>
              <option value="">{t("filters.currency")}</option>
              {facets.currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </>
        ) : null}

        <label className="min-h-11 px-3 py-2 rounded-md border border-hairline flex items-center gap-2 text-sm">
          <input type="checkbox" name="cashback" value="1" defaultChecked={filters.cashbackOnly} className="w-4 h-4" />
          {t("filters.cashback")}
        </label>

        <button type="submit" className="px-4 py-2 rounded-md bg-accent text-accent-foreground text-sm font-medium">
          {t("search")}
        </button>
      </form>

      {/* Цена без валюты условием не является — суммы разных валют не складываются
          (решения CK и CL), и молчать об этом значило бы показать отбор, которого нет. */}
      {needCurrency ? <p className="text-xs text-accent mb-3">{t("filters.currencyNeeded")}</p> : null}
      {filters.cashbackOnly ? <p className="text-[11px] text-muted mb-3">{t("filters.cashbackNote")}</p> : null}
      {hasAnyFilter(filters) ? (
        <p className="mb-5">
          <Link href={query({ format: null, lang: null, priceMax: null, cur: null, cashback: null, page: null, ...Object.fromEntries(templateFields.map((f) => [`${ATTR_PARAM_PREFIX}${f.key}`, null])) })} className="text-xs underline">
            {t("filters.reset")}
          </Link>
        </p>
      ) : null}

      {/* Камерой — отдельно от формы поиска: снятый код ведёт прямо в паспорт, а не в
          список совпадений, и перезагружать страницу для этого незачем. */}
      <div className="mb-8">
        <ProductBarcodeSearch locale={locale} />
      </div>

      <p className="text-xs text-muted mb-4">{t("found", { count: total })}</p>

      {rows.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {rows.map((r) => (
            <ProductCardView
              key={r.id}
              // Ссылка ведёт сразу на вид по умолчанию (слайс DY): модель с осью видов
              // всё равно отдала бы 307 на него, и лишний переход тут ни к чему.
              href={`/${locale}/product/${r.defaultSlug ?? r.slug}`}
              name={r.name}
              brand={r.brand}
              photoUrl={r.photoUrl}
              icon={kindSpec(r.kind).icon}
              kindLabel={t(`kind.${r.kind}`)}
              // Путь рубрики вместо категории: «Спорт и фитнес › Йога» говорит о занятии
              // больше, чем «Услуги», а у товара рубрики нет и остаётся категория.
              categoryLabel={(() => {
                const node = findRubricById(rubricTree, r.rubricId);
                return node ? pathOf(rubricTree, node, locale).join(" › ") : t(`category.${r.category}`);
              })()}
              hasVideo={r.hasVideo}
              videoTitle={t("hasVideo")}
              ownerLine={r.ownerName ? t("byManufacturer", { name: r.ownerName }) : null}
              // У занятия в карточке стоят его виды («В студии · Онлайн»), а у товара —
              // число вариантов: это разные вопросы, и слова у них свои.
              variantsLine={
                r.formats.length > 0
                  ? r.formats.map((f) => t(`format.${f}`)).join(" · ")
                  : r.variantCount > 0
                    ? t("variants.count", { count: r.variantCount })
                    : null
              }
              lifecycle={
                r.lifecycle === "ACTIVE"
                  ? null
                  : { label: t(`lifecycle.mark.${r.lifecycle}`), loud: r.lifecycle === "RECALLED" }
              }
              rating={(() => {
                const sum = ratings.get(r.id);
                return sum && sum.average !== null ? { average: sum.average, count: sum.count } : null;
              })()}
            />
          ))}
        </div>
      )}

      {pages > 1 ? (
        <nav className="flex items-center gap-3 mt-8 text-sm">
          {page > 1 ? (
            <Link href={query({ page: page - 1 })} className="px-3 py-2 border border-hairline rounded-md">
              {t("prev")}
            </Link>
          ) : null}
          <span className="num text-muted">{t("pageOf", { page, pages })}</span>
          {page < pages ? (
            <Link href={query({ page: page + 1 })} className="px-3 py-2 border border-hairline rounded-md">
              {t("next")}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </main>
  );
}
