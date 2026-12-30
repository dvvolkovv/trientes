import { attrOptionLabel } from "@/lib/products/attr-label";
import Link from "next/link";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { kindSpec } from "@/lib/products/kinds";
import { readCatalog, readCatalogCombos, readCatalogFacets, readScopeCities, readStyleCounts } from "@/lib/products/read";
import { ProductBarcodeSearch } from "@/components/product/barcode-search";
import { ProductCardView } from "@/components/product/card-view";
import { ScopeBar } from "@/components/catalog/scope-bar";
import { SavedSearches } from "@/components/catalog/saved-searches";
import { readReviewSummaries } from "@/lib/reviews/read";
import { readRubricTree } from "@/lib/rubrics/read";
import { findRubricById, findRubricBySlug, pathOf, resolveRubricFilter, rubricFields, rubricName } from "@/lib/rubrics/tree";
import { FORMAT_ORDER } from "@/lib/products/formats";
import { ATTR_PARAM_PREFIX, catalogTemplateFields, hasAnyFilter, parseCatalogFilters, priceNeedsCurrency } from "@/lib/products/filters";
import {
  buildBranchTiles,
  buildDirectionTiles,
  buildSectionTiles,
  isCatalogBranch,
  parseSectionKey,
  type CatalogBranch,
} from "@/lib/catalog/tree";
import { parseScopeParams, resolveScope, SCOPE_WORLD } from "@/lib/catalog/scope";
import { BUYER_COUNTRY_COOKIE } from "@/lib/products/country-terms";
import { countryByIp } from "@/lib/geoip/store";
import { clientIp } from "@/lib/client-ip";
import { countryLabel } from "@/lib/country-label";

export const dynamic = "force-dynamic";

const SITE = "https://trientes.org";

/** Страны выбора: те, куда наши продавцы объявили продажу, плюс выбранная сейчас. */
const SCOPE_COUNTRY_LIMIT = 24;

type SearchParams = Record<string, string | string[] | undefined>;

function one(raw: string | string[] | undefined): string {
  return (Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "")).trim();
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "products" });
  return {
    title: { absolute: `${t("title")} · Trientes` },
    description: t("metaDescription"),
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

  // ——— где смотрим ———
  // Выбор в адресе старше cookie, cookie старше догадки по адресу посетителя: спорить с
  // человеком о том, где он находится, нам нечем (разбор в `catalog/scope.ts`).
  const cookieStore = await cookies();
  const hdrs = await headers();
  const guess = await countryByIp(clientIp(new Request(SITE, { headers: hdrs })));
  const scope = resolveScope({
    param: parseScopeParams(sp),
    cookie: cookieStore.get(BUYER_COUNTRY_COOKIE)?.value ?? null,
    guess,
  });
  const country = scope.mode === "country" ? scope.country : null;
  const city = scope.city;

  // ——— что ищете ———
  const branchRaw = one(sp.b);
  const branch: CatalogBranch | null = isCatalogBranch(branchRaw) ? branchRaw : null;
  const sectionKey = one(sp.sec) || null;
  const section = parseSectionKey(sectionKey);
  const dirSlug = one(sp.dir) || null;
  const styleSlug = one(sp.style) || null;

  const rubricTree = await readRubricTree();

  // Старый адрес `?rubric=<slug>` (ссылки из крошек паспорта и карточек, слайс DX)
  // остаётся живым: он раскладывается на нынешние шаги, а не отвечает пустотой.
  const legacyRubric = one(sp.rubric);
  let effectiveSection = sectionKey;
  let effectiveDir = dirSlug;
  let effectiveStyle = styleSlug;
  let effectiveBranch = branch;
  if (legacyRubric && !sectionKey && !dirSlug) {
    const node = findRubricBySlug(rubricTree, legacyRubric);
    if (node) {
      effectiveBranch = effectiveBranch ?? "services";
      if (node.level === "SECTION") effectiveSection = `r:${node.slug}`;
      if (node.level === "DIRECTION") {
        const parent = findRubricById(rubricTree, node.parentId);
        effectiveSection = parent ? `r:${parent.slug}` : effectiveSection;
        effectiveDir = node.slug;
      }
      if (node.level === "STYLE") {
        const dir = findRubricById(rubricTree, node.parentId);
        const parent = dir ? findRubricById(rubricTree, dir.parentId) : null;
        effectiveSection = parent ? `r:${parent.slug}` : effectiveSection;
        effectiveDir = dir?.slug ?? null;
        effectiveStyle = node.slug;
      }
    }
  }
  const effectiveSectionRef = parseSectionKey(effectiveSection);

  // Отбор по рубрике: стиль сильнее направления, направление — раздела.
  const rubricSlug = effectiveStyle ?? effectiveDir ?? (effectiveSectionRef?.kind === "rubric" ? effectiveSectionRef.key : null);
  const rubricFilter = rubricSlug ? resolveRubricFilter(rubricTree, rubricSlug) : null;

  // ——— уточнения ———
  const picked = effectiveDir ? findRubricBySlug(rubricTree, effectiveDir) : null;
  const direction = picked?.level === "DIRECTION" ? picked : null;
  const templateFields = catalogTemplateFields({
    kind: null,
    format: FORMAT_ORDER.find((f) => f === one(sp.format)) ?? null,
    category: effectiveSectionRef?.kind === "category" ? effectiveSectionRef.key : direction?.categoryKey ?? null,
    rubricFields: direction ? rubricFields(direction) : [],
  });
  const filters = parseCatalogFilters(sp, templateFields);
  const needCurrency = priceNeedsCurrency(sp);

  const [combos, facets, cities] = await Promise.all([
    readCatalogCombos({ country, city, q }),
    readCatalogFacets(),
    country ? readScopeCities(country) : Promise.resolve([] as string[]),
  ]);

  const branchTiles = buildBranchTiles(combos);
  const sectionTiles = buildSectionTiles(combos, rubricTree, effectiveBranch, locale);
  const directionTiles = buildDirectionTiles(combos, rubricTree, effectiveSection, locale);
  const styleCounts = direction ? await readStyleCounts({ directionIds: [direction.id], country, city }) : new Map<string, number>();
  const styleTiles = direction
    ? direction.children.map((s) => ({ key: s.slug, label: rubricName(s.names, locale), count: styleCounts.get(s.id) ?? 0 })).filter((s) => s.count > 0)
    : [];

  const { rows, total, page, pages } = await readCatalog({
    q,
    rubric: rubricFilter,
    filters,
    page: Number(one(sp.page) || "1"),
    country,
    city,
    branch: effectiveBranch,
    section: effectiveSection,
    classCode: one(sp.class) || null,
  });
  const ratings = await readReviewSummaries(rows.map((r) => r.id));
  // Сколько того же самого нашлось бы по всему миру: страновой отбор прячет позиции без
  // продавца в этой стране, и выход из пустого экрана должен быть виден (правило BK).
  const worldTotal = country ? (await readCatalog({ q, rubric: rubricFilter, filters, branch: effectiveBranch, section: effectiveSection, classCode: one(sp.class) || null, page: 1 })).total : total;

  const query = (next: Record<string, string | number | null>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (k === "page" || k === "rubric") continue;
      const value = one(v);
      if (value) u.set(k, value);
    }
    // Старый адрес раскладывается на шаги, чтобы ссылки внутри страницы были нынешнего вида.
    if (effectiveSection) u.set("sec", effectiveSection);
    if (effectiveDir) u.set("dir", effectiveDir);
    if (effectiveStyle) u.set("style", effectiveStyle);
    if (effectiveBranch) u.set("b", effectiveBranch);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") u.delete(k);
      else u.set(k, String(v));
    }
    const text = u.toString();
    return text ? `?${text}` : "?";
  };

  const languageLabel = (code: string) => {
    try {
      return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const sectionLabel = (key: string, label: string | null) => {
    const ref = parseSectionKey(key);
    return label ?? (ref?.kind === "category" ? t(`category.${ref.key}`) : key);
  };

  const TILE = "min-h-16 flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-start";
  const CHIP = "min-h-9 rounded-full border px-3 text-[13px] inline-flex items-center gap-1.5";
  const FIELD = "min-w-0 max-w-full flex-1 basis-32 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";

  const scopeCountries = Array.from(new Set([...(country ? [country] : []), ...facets.countries])).slice(0, SCOPE_COUNTRY_LIMIT);

  // Отвеченный шаг сворачивается в строку с «изменить», следующий открывается под ним.
  const doneRow = (key: string, value: string, reset: Record<string, string | null>) => (
    <div className="mb-2 flex min-h-12 items-center gap-3 rounded-xl border border-hairline px-3.5">
      <span className="text-[11px] uppercase tracking-[0.12em] text-muted">{key}</span>
      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{value}</span>
      <Link href={query({ ...reset, page: null })} className="text-[12.5px] text-accent">
        {t("steps.change")}
      </Link>
    </div>
  );

  return (
    <main className="mx-auto max-w-[1100px] px-4 py-10 md:px-12 md:py-12">
      <h1 className="mb-4 text-[28px] font-bold tracking-[-0.03em] md:text-[40px]">{t("title")}</h1>

      <ScopeBar
        mode={scope.mode}
        country={country}
        countryLabel={country ? countryLabel(locale, country) : null}
        city={city}
        guessed={scope.source === "guess"}
        countries={scopeCountries.map((c) => ({ code: c, label: countryLabel(locale, c) }))}
        cities={cities}
        labels={{
          here: t("scope.here"),
          world: t("scope.world"),
          near: t("scope.near"),
          guess: t("scope.guess"),
          pickCountry: t("scope.pickCountry"),
          city: t("scope.city"),
          wholeCountry: t("scope.wholeCountry"),
          note: t("scope.note"),
          locating: t("scope.locating"),
          denied: t("scope.denied"),
          change: t("scope.change"),
        }}
      />

      <form action="" method="get" className="mb-3 flex gap-2">
        <input
          name="q"
          defaultValue={q}
          placeholder={t("searchPlaceholder")}
          className="min-h-12 min-w-0 flex-1 rounded-xl border border-hairline bg-card px-3.5 text-base"
        />
        {/* Шаги и страна остаются при поиске словом: иначе набранное слово молча
            сбрасывало бы отбор, который человек уже сделал. */}
        {effectiveBranch ? <input type="hidden" name="b" value={effectiveBranch} /> : null}
        {effectiveSection ? <input type="hidden" name="sec" value={effectiveSection} /> : null}
        {effectiveDir ? <input type="hidden" name="dir" value={effectiveDir} /> : null}
        {effectiveStyle ? <input type="hidden" name="style" value={effectiveStyle} /> : null}
        {scope.mode === "world" ? <input type="hidden" name="scope" value="world" /> : null}
        {country ? <input type="hidden" name="country" value={country} /> : null}
        {city ? <input type="hidden" name="city" value={city} /> : null}
        <button type="submit" className="min-h-12 shrink-0 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground">{t("search")}</button>
      </form>

      <SavedSearches
        name={
          (effectiveDir ? rubricName(findRubricBySlug(rubricTree, effectiveDir)?.names ?? { en: effectiveDir }, locale) : null) ??
          (effectiveSection ? sectionLabel(effectiveSection, sectionTiles.find((s) => s.key === effectiveSection)?.label ?? null) : null) ??
          (effectiveBranch ? t(`branch.${effectiveBranch}`) : q || t("title"))
        }
        canSave={Boolean(effectiveBranch || effectiveSection || effectiveDir || q)}
        labels={{ remember: t("saved.remember"), remove: t("saved.remove") }}
      />

      {/* ——— ступени ——— */}
      {effectiveBranch ? (
        doneRow(t("steps.branch"), t(`branch.${effectiveBranch}`), { b: null, sec: null, dir: null, style: null })
      ) : branchTiles.length > 1 ? (
        <section className="mb-2 rounded-xl border border-hairline bg-card p-3.5">
          <div className="mb-2 text-[12px] uppercase tracking-[0.14em] text-muted">{t("steps.branch")}</div>
          <div className="grid grid-cols-2 gap-2">
            {branchTiles.map((b) => (
              <Link key={b.key} href={query({ b: b.key, page: null })} className={`${TILE} border-hairline bg-card-alt`}>
                <span className="text-[15px] font-semibold leading-tight">{t(`branch.${b.key}`)}</span>
                <span className="num text-[11.5px] text-muted">{b.count}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {effectiveSection ? (
        doneRow(
          t("steps.section"),
          sectionLabel(effectiveSection, sectionTiles.find((s) => s.key === effectiveSection)?.label ?? null),
          { sec: null, dir: null, style: null },
        )
      ) : sectionTiles.length ? (
        <section className="mb-2 rounded-xl border border-hairline bg-card p-3.5">
          <div className="mb-2 text-[12px] uppercase tracking-[0.14em] text-muted">{t("steps.section")}</div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            {sectionTiles.map((s) => (
              <Link key={s.key} href={query({ sec: s.key, dir: null, style: null, page: null })} className={`${TILE} border-hairline bg-card-alt`}>
                <span className="text-[14.5px] font-semibold leading-tight">{sectionLabel(s.key, s.label)}</span>
                <span className="num text-[11.5px] text-muted">{s.count}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {effectiveSection && effectiveDir ? (
        doneRow(
          t("steps.direction"),
          rubricName(findRubricBySlug(rubricTree, effectiveDir)?.names ?? { en: effectiveDir }, locale),
          { dir: null, style: null },
        )
      ) : effectiveSection && directionTiles.length ? (
        <section className="mb-2 rounded-xl border border-hairline bg-card p-3.5">
          <div className="mb-2 text-[12px] uppercase tracking-[0.14em] text-muted">{t("steps.direction")}</div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            {directionTiles.map((d) => (
              <Link key={d.key} href={query({ dir: d.key, style: null, page: null })} className={`${TILE} border-hairline bg-card-alt`}>
                <span className="text-[14.5px] font-semibold leading-tight">{d.label}</span>
                <span className="num text-[11.5px] text-muted">{d.count}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {styleTiles.length ? (
        <section className="mb-2 rounded-xl border border-hairline bg-card p-3.5">
          <div className="mb-2 text-[12px] uppercase tracking-[0.14em] text-muted">{t("steps.style")}</div>
          <div className="flex flex-wrap gap-2">
            <Link href={query({ style: null, page: null })} className={`${CHIP} ${effectiveStyle ? "border-hairline bg-card-alt" : "border-accent bg-accent font-medium text-accent-foreground"}`}>
              {t("steps.any")}
            </Link>
            {styleTiles.map((s) => (
              <Link
                key={s.key}
                href={query({ style: effectiveStyle === s.key ? null : s.key, page: null })}
                className={`${CHIP} ${effectiveStyle === s.key ? "border-accent bg-accent font-medium text-accent-foreground" : "border-hairline bg-card-alt"}`}
              >
                {s.label} <span className="num text-[11.5px] opacity-70">{s.count}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* ——— уточнения: последними и свёрнутыми ——— */}
      {effectiveSection || q ? (
        <details className="mb-4 rounded-xl border border-hairline bg-card">
          <summary className="flex min-h-12 cursor-pointer items-center px-3.5 text-[12px] uppercase tracking-[0.14em] text-muted">
            {t("steps.refine")}
          </summary>
          <form action="" method="get" className="flex flex-wrap gap-2 px-3.5 pb-3.5">
            {q ? <input type="hidden" name="q" value={q} /> : null}
            {effectiveBranch ? <input type="hidden" name="b" value={effectiveBranch} /> : null}
            {effectiveSection ? <input type="hidden" name="sec" value={effectiveSection} /> : null}
            {effectiveDir ? <input type="hidden" name="dir" value={effectiveDir} /> : null}
            {effectiveStyle ? <input type="hidden" name="style" value={effectiveStyle} /> : null}
            {scope.mode === "world" ? <input type="hidden" name="scope" value="world" /> : null}
            {country ? <input type="hidden" name="country" value={country} /> : null}
            {city ? <input type="hidden" name="city" value={city} /> : null}

            {effectiveBranch === "services" ? (
              <select name="format" defaultValue={filters.format ?? ""} className={FIELD} aria-label={t("filters.allFormats")}>
                <option value="">{t("filters.allFormats")}</option>
                {FORMAT_ORDER.map((f) => (
                  <option key={f} value={f}>
                    {t(`format.${f}`)}
                  </option>
                ))}
              </select>
            ) : null}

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
                  className="min-w-0 flex-1 basis-24 rounded-md border border-hairline bg-card px-3 py-2 text-base md:text-sm"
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

            <label className="flex min-h-11 items-center gap-2 rounded-md border border-hairline px-3 py-2 text-sm">
              <input type="checkbox" name="cashback" value="1" defaultChecked={filters.cashbackOnly} className="h-4 w-4" />
              {t("filters.cashback")}
            </label>

            <button type="submit" className="min-h-12 shrink-0 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground">{t("search")}</button>
          </form>
        </details>
      ) : null}

      {needCurrency ? <p className="mb-3 text-xs text-accent">{t("filters.currencyNeeded")}</p> : null}

      {hasAnyFilter(filters) || effectiveBranch || q ? (
        <p className="mb-4">
          <Link
            href={`/${locale}/products${scope.mode === "world" ? "?scope=world" : country ? `?country=${country}${city ? `&city=${encodeURIComponent(city)}` : ""}` : ""}`}
            className="text-xs underline"
          >
            {t("filters.reset")}
          </Link>
        </p>
      ) : null}

      <div className="mb-6">
        <ProductBarcodeSearch locale={locale} />
      </div>

      <p className="mb-4 text-xs text-muted">
        {t("found", { count: total })}
        {country ? <> · {countryLabel(locale, country)}{city ? `, ${city}` : ""}</> : <> · {t("scope.world")}</>}
      </p>

      {rows.length === 0 ? (
        <div>
          <p className="text-muted">{t("empty")}</p>
          {country && worldTotal > 0 ? (
            <Link
              href={query({ scope: "world", country: null, city: null, page: null })}
              className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-accent px-4 text-sm font-medium text-accent"
            >
              {t("moreWorld", { count: worldTotal })}
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {rows.map((r) => (
            <ProductCardView
              key={r.id}
              href={`/${locale}/product/${r.defaultSlug ?? r.slug}`}
              name={r.name}
              brand={r.brand}
              photoUrl={r.photoUrl}
              icon={kindSpec(r.kind).icon}
              kindLabel={t(`kind.${r.kind}`)}
              categoryLabel={(() => {
                const node = findRubricById(rubricTree, r.rubricId);
                return node ? pathOf(rubricTree, node, locale).join(" › ") : t(`category.${r.category}`);
              })()}
              hasVideo={r.hasVideo}
              videoTitle={t("hasVideo")}
              ownerLine={r.ownerName ? t("byManufacturer", { name: r.ownerName }) : null}
              variantsLine={
                r.formats.length > 0
                  ? r.formats.map((f) => t(`format.${f}`)).join(" · ")
                  : r.variantCount > 0
                    ? t("variants.count", { count: r.variantCount })
                    : null
              }
              lifecycle={r.lifecycle === "ACTIVE" ? null : { label: t(`lifecycle.mark.${r.lifecycle}`), loud: r.lifecycle === "RECALLED" }}
              rating={(() => {
                const sum = ratings.get(r.id);
                return sum && sum.average !== null ? { average: sum.average, count: sum.count } : null;
              })()}
            />
          ))}
        </div>
      )}

      {/* Страновой отбор прячет позиции без продавца в этой стране — выход должен быть виден. */}
      {country && rows.length > 0 && worldTotal > total ? (
        <p className="mt-5 text-sm">
          <Link href={query({ scope: "world", country: null, city: null, page: null })} className="underline">
            {t("moreWorld", { count: worldTotal - total })}
          </Link>
        </p>
      ) : null}

      {pages > 1 ? (
        <nav className="mt-8 flex items-center gap-3 text-sm">
          {page > 1 ? (
            <Link href={query({ page: page - 1 })} className="rounded-md border border-hairline px-3 py-2">
              {t("prev")}
            </Link>
          ) : null}
          <span className="num text-muted">{t("pageOf", { page, pages })}</span>
          {page < pages ? (
            <Link href={query({ page: page + 1 })} className="rounded-md border border-hairline px-3 py-2">
              {t("next")}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </main>
  );
}
