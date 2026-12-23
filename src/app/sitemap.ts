import type { MetadataRoute } from "next";
import { prisma } from "@/lib/prisma";
import { LIVE_CARD_COMPANY } from "@/lib/company-visibility";
import { SUPPORTED_LOCALES, DEFAULT_LOCALE } from "@/lib/locales";
import { NOT_DELETED } from "@/lib/soft-delete";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { COIN_HAS_PAGE } from "@/lib/coin-page-exists";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

type Entry = MetadataRoute.Sitemap[number];

// Build hreflang alternate URLs so search engines map a single canonical entry
// across every supported locale. We expose only the default locale (en) as the
// primary URL and list the rest under `alternates.languages` — the count comes
// from SUPPORTED_LOCALES, so adding a language needs no edit here.
function withAlternates(path: string, lastModified?: Date): Entry {
  const languages: Record<string, string> = {};
  for (const l of SUPPORTED_LOCALES) languages[l] = `${SITE}/${l}${path}`;
  return {
    url: `${SITE}/${DEFAULT_LOCALE}${path}`,
    lastModified,
    changeFrequency: "daily",
    priority: path === "" ? 1.0 : 0.7,
    alternates: { languages },
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();

  const staticPaths = ["", "/exchanges", "/fintech", "/companies", "/markets", "/compare", "/products"];
  const staticEntries = staticPaths.map((p) => withAlternates(p, now));

  const [coins, cards, exchanges, fintechs, companies, products] = await Promise.all([
    prisma.coin.findMany({
      // Только те, у кого страница есть: карта сайта обещала 52 страницы, которых нет.
      where: { isActive: true, ...COIN_HAS_PAGE },
      orderBy: { rank: "asc" },
      take: 500,
      select: { id: true, updatedAt: true },
    }),
    // Self-listed cards have their own slugs and are not in the Coin table.
    prisma.coinCard.findMany({
      where: { status: "APPROVED", coinId: null, ...LIVE_CARD_COMPANY },
      orderBy: { completeness: "desc" },
      take: 500,
      select: { slug: true, updatedAt: true },
    }),
    prisma.exchange.findMany({
      orderBy: { trustScoreRank: "asc" },
      take: 500,
      select: { id: true, updatedAt: true },
    }),
    prisma.fintechCompany.findMany({
      where: { status: "APPROVED" },
      orderBy: { displayName: "asc" },
      take: 500,
      select: { slug: true, updatedAt: true },
    }),
    prisma.company.findMany({
      where: { status: "APPROVED", ...NOT_DELETED },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, updatedAt: true },
    }),
    // Паспорта товара: правило видимости одно на весь сайт — черновик, снятый надзором,
    // удалённый и признанный дублем в карту сайта не идут (их страницы отдают 404 и 308).
    prisma.product.findMany({
      where: { ...VISIBLE_PRODUCT },
      orderBy: { updatedAt: "desc" },
      take: 500,
      select: { slug: true, updatedAt: true },
    }),
  ]);

  const dynamic: Entry[] = [
    ...coins.map((c) => withAlternates(`/coin/${c.id}`, c.updatedAt)),
    ...cards.map((c) => withAlternates(`/coin/${c.slug}`, c.updatedAt)),
    ...exchanges.map((e) => withAlternates(`/exchanges/${e.id}`, e.updatedAt)),
    ...fintechs.map((f) => withAlternates(`/fintech/${f.slug}`, f.updatedAt)),
    ...companies.map((c) => withAlternates(`/companies/${c.id}`, c.updatedAt)),
    ...products.map((p) => withAlternates(`/product/${p.slug}`, p.updatedAt)),
  ];

  return [...staticEntries, ...dynamic];
}
