import Link from "next/link";
import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { PRODUCT_KINDS, kindSpec } from "@/lib/products/kinds";
import { readCatalog } from "@/lib/products/read";
import { ProductBarcodeSearch } from "@/components/product/barcode-search";
import { ProductCardView } from "@/components/product/card-view";
import { readReviewSummaries } from "@/lib/reviews/read";
import { readRubricTree } from "@/lib/rubrics/read";
import { findRubricById, pathOf, resolveRubricFilter, rubricName } from "@/lib/rubrics/tree";

export const dynamic = "force-dynamic";

const SITE = "https://trientes.org";

type SearchParams = { q?: string; category?: string; kind?: string; rubric?: string; page?: string };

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

  const q = (sp.q ?? "").trim();
  const category = (sp.category ?? "").trim();
  const kind = (sp.kind ?? "").trim();
  const rubricSlug = (sp.rubric ?? "").trim();
  // Дерево читается всегда: по нему же собираются подписи путей в карточках.
  const rubricTree = await readRubricTree();
  const rubricFilter = rubricSlug ? resolveRubricFilter(rubricTree, rubricSlug) : null;
  const { rows, total, page, pages } = await readCatalog({
    q,
    category,
    kind,
    rubric: rubricFilter,
    page: Number(sp.page ?? "1"),
  });
  // Средние оценки — одним запросом на страницу, а не на карточку: запрос на строку это
  // ровно тот дефект производительности, который живой прогон нашёл в AD.
  const ratings = await readReviewSummaries(rows.map((r) => r.id));

  const query = (next: Record<string, string | number>) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (category) u.set("category", category);
    if (kind) u.set("kind", kind);
    if (rubricSlug) u.set("rubric", rubricSlug);
    for (const [k, v] of Object.entries(next)) u.set(k, String(v));
    return `?${u.toString()}`;
  };

  return (
    <main className="max-w-[1100px] mx-auto px-4 md:px-12 py-12">
      <header className="mb-8">
        <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-2">{t("kicker")}</div>
        <h1 className="text-[36px] md:text-[44px] font-bold tracking-[-0.03em] mb-2">{t("title")}</h1>
        <p className="text-muted">{t("subtitle")}</p>
      </header>

      <form action="" method="get" className="flex flex-wrap gap-2 mb-8">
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
        <button type="submit" className="px-4 py-2 rounded-md bg-accent text-accent-foreground text-sm font-medium">
          {t("search")}
        </button>
      </form>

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
