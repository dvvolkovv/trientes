import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ShopGroupsManager } from "@/components/shop-groups/manager";
import { readCompanyOffers } from "@/lib/products/offers-read";
import { readShopGroups } from "@/lib/shop-groups/read";
import { readRubricTree } from "@/lib/rubrics/read";
import { rubricName, type RubricNode } from "@/lib/rubrics/tree";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";

export const dynamic = "force-dynamic";

/** Сколько позиций витрины читаем для групп: полка правилом считается по всем. */
const OFFERS_TAKE = 500;

/**
 * Свои группы витрины магазина (слайс JT, прототип каталога 29.12 — «Свои группы»).
 * Видит носитель `products: VIEW`, правит — `products: EDIT`.
 *
 * Условия правила предлагаются только те, что **встречаются у позиций магазина**
 * (ветки, группы каталога, страны происхождения): условие, которому не подходит ни
 * одна позиция, — пустая полка с первого дня (правило BI).
 */
export default async function ShopGroupsPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetShopGroups");
  const tCat = await getTranslations("products.category");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "products")) notFound();
  const editable = canEditSection(permissions, "products");

  const [groups, offers, tree] = await Promise.all([
    readShopGroups(company.id),
    readCompanyOffers(company.id, OFFERS_TAKE),
    readRubricTree({ includeArchived: true }),
  ]);

  const byId = new Map<string, RubricNode>();
  const walk = (nodes: RubricNode[]) => {
    for (const n of nodes) {
      byId.set(n.id, n);
      walk(n.children);
    }
  };
  walk(tree);
  const labelOf = (rid: string) => {
    const node = byId.get(rid);
    if (!node) return null;
    const parent = node.parentId ? byId.get(node.parentId) : null;
    return parent ? `${rubricName(parent.names, locale)} › ${rubricName(node.names, locale)}` : rubricName(node.names, locale);
  };
  const rubricIds = new Set<string>();
  for (const o of offers) {
    if (o.rubricId) rubricIds.add(o.rubricId);
    if (o.rubricParentId) rubricIds.add(o.rubricParentId);
  }
  // Ветка из уже сохранённого правила остаётся в списке, даже если позиций в ней
  // больше нет: иначе форма молча сбросила бы условие при правке имени.
  for (const g of groups) {
    const rid = (g.rule as { rubricId?: unknown } | null)?.rubricId;
    if (typeof rid === "string") rubricIds.add(rid);
  }
  const rubrics = [...rubricIds]
    .map((rid) => ({ id: rid, label: labelOf(rid) }))
    .filter((r): r is { id: string; label: string } => r.label !== null)
    .sort((a, b) => a.label.localeCompare(b.label, locale));
  const categories = [...new Set(offers.map((o) => o.category))].map((key) => ({
    key,
    label: tCat.has(key as never) ? tCat(key as never) : key,
  }));
  const countries = [...new Set(offers.map((o) => o.originCountry).filter((c): c is string => !!c))].sort();

  return (
    <main className="mx-auto max-w-[760px] px-4 py-10 md:px-6">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <h1 className="text-[22px] font-semibold">{t("title")}</h1>
      <p className="mb-6 mt-1 text-[13px] text-muted">{t("subtitle")}</p>
      <ShopGroupsManager
        companyId={company.id}
        locale={locale}
        editable={editable}
        groups={groups.map((g) => ({ id: g.id, name: g.name, kind: g.kind, rule: g.rule, productIds: g.productIds }))}
        offers={offers.map((o) => ({
          productId: o.productId,
          name: o.name,
          unit: o.unit,
          price: o.price,
          currency: o.currency,
          rubricId: o.rubricId,
          rubricParentId: o.rubricParentId,
          category: o.category,
          originCountry: o.originCountry,
          inStock: o.inStock,
        }))}
        rubrics={rubrics}
        categories={categories}
        countries={countries}
        currencies={[...OFFER_CURRENCIES]}
      />
    </main>
  );
}
