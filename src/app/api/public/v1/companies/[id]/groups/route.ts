import { buildCompanyCard } from "@/lib/company-card/view";
import { readCompanyOffers } from "@/lib/products/offers-read";
import { readShopGroups, showcaseShelves } from "@/lib/shop-groups/read";
import { publicError, publicJson, publicRate } from "@/lib/public-api/rate";
import { DEFAULT_LOCALE, pickLocale } from "@/lib/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/**
 * `GET /api/public/v1/companies/<id>/groups` — свои группы магазина (слайс JT) так, как
 * их видит покупатель на витрине: те же `buildCompanyCard`, `readCompanyOffers` и
 * `showcaseShelves`, что рисуют `/companies/<id>/showcase` (урок BX — вторая сборка
 * разошлась бы с первой). Без ключа: те же сведения открыты на странице.
 *
 * Пустая полка не отдаётся (правило BI), выключенный продавцом модуль товаров (BX) даёт
 * пустой список, предприятие, которого снаружи нет, — 404 (правило DH).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const verdict = await publicRate(req);
  if (!verdict.ok) return publicError(429, "rate_limited", verdict);
  const { id } = await params;
  const url = new URL(req.url);
  const locale = pickLocale(url.searchParams.get("locale") ?? DEFAULT_LOCALE);

  const card = await buildCompanyCard({ companyId: id, locale });
  if (!card) return publicError(404, "not_found", verdict);

  const groups = card.offers.length > 0 ? await readShopGroups(card.id) : [];
  const offers = groups.length > 0 ? await readCompanyOffers(card.id, 500) : [];
  const shelves = showcaseShelves(groups, offers);

  return publicJson(
    {
      company: { id: card.id, name: card.displayName, url: `${ORIGIN}/${locale}/companies/${card.id}/showcase` },
      groups: shelves.map((g) => ({
        id: g.id,
        name: g.name,
        url: `${ORIGIN}/${locale}/companies/${card.id}/showcase?group=${g.id}`,
        products: g.members.map((o) => ({
          id: o.productId,
          slug: o.slug,
          name: o.name,
          url: `${ORIGIN}/${locale}/product/${o.slug}?from=${card.id}`,
          price: o.price,
          currency: o.currency,
          unit: o.unit,
          in_stock: o.inStock,
        })),
      })),
    },
    verdict,
  );
}
