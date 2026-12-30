import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { LIVE_CARD_COMPANY, PUBLIC_COMPANY } from "@/lib/company-visibility";
import { COIN_HAS_PAGE } from "@/lib/coin-page-exists";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { codeQueryWhere } from "@/lib/classification/where";
import { formatTcc, formatTrientesNo, parseTccQuery } from "@/lib/classification/tcc";
import { parseRubricNames, rubricName } from "@/lib/rubrics/tree";

export const dynamic = "force-dynamic";

type Hit = {
  kind: "coin" | "coinCard" | "exchange" | "fintech" | "company" | "product" | "class";
  id: string;
  title: string;
  subtitle: string | null;
  logoUrl: string | null;
  href: string;
};

const PER_GROUP = 5;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const locale = (url.searchParams.get("locale") ?? "en").trim() || "en";
  if (q.length < 2) return NextResponse.json({ hits: [] satisfies Hit[] });

  // Набранное — код Trientes (слайс JV): номер позиции, штрихкод или начало кода класса.
  const codeHits = await searchByCode(q, locale);
  if (codeHits) return NextResponse.json({ hits: codeHits }, { headers: { "cache-control": "no-store" } });

  const [coins, cards, exchanges, fintechs, companies] = await Promise.all([
    prisma.coin.findMany({
      where: {
        isActive: true,
        // Монета без цены и без карточки страницы не имеет: ссылка на неё — приглашение
        // в 404 (живой замер 23.12.2026 — 52 такие монеты). Через `AND`, а не спредом:
        // у запроса уже есть свой `OR` по имени, и второй его перезаписал бы молча
        // (ровно ловушка AR).
        AND: [COIN_HAS_PAGE],
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { symbol: { contains: q, mode: "insensitive" } },
          { slug: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, name: true, symbol: true, slug: true, logoUrl: true, rank: true },
      orderBy: [{ rank: "asc" }],
      take: PER_GROUP,
    }),
    // Self-listed cards live outside the CoinGecko-backed Coin table. A card
    // bound to an existing Coin (coinId set) is already represented by that
    // coin's hit, so only unbound cards are searched here.
    prisma.coinCard.findMany({
      where: {
        status: "APPROVED",
        coinId: null,
        // Через AND, а не россыпью: у этого `where` уже есть свой `OR` под
        // поиск по имени, и подмешанный сверху перезаписал бы его.
        AND: [LIVE_CARD_COMPANY],
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { symbol: { contains: q, mode: "insensitive" } },
          { slug: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, name: true, symbol: true, slug: true, logoUrl: true },
      orderBy: [{ completeness: "desc" }],
      take: PER_GROUP,
    }),
    prisma.exchange.findMany({
      where: {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { id: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, name: true, logoUrl: true, country: true, trustScoreRank: true },
      orderBy: [{ trustScoreRank: { sort: "asc", nulls: "last" } }],
      take: PER_GROUP,
    }),
    prisma.fintechCompany.findMany({
      where: {
        status: "APPROVED",
        OR: [
          { displayName: { contains: q, mode: "insensitive" } },
          { slug: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, slug: true, displayName: true, logoUrl: true, countryCode: true },
      orderBy: [{ source: "asc" }, { displayName: "asc" }],
      take: PER_GROUP,
    }),
    prisma.company.findMany({
      where: {
        ...PUBLIC_COMPANY,
        OR: [
          { displayName: { contains: q, mode: "insensitive" } },
          { legalName: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true, displayName: true, legalName: true, logoUrl: true, country: true, countryCode: true },
      orderBy: [{ kybStatus: "desc" }, { createdAt: "desc" }],
      take: PER_GROUP,
    }),
  ]);

  const hits: Hit[] = [
    ...coins.map((c) => ({
      kind: "coin" as const,
      id: c.id,
      title: c.name,
      subtitle: c.symbol.toUpperCase(),
      logoUrl: c.logoUrl,
      href: `/${locale}/coin/${c.slug}`,
    })),
    ...cards.map((c) => ({
      kind: "coinCard" as const,
      id: c.id,
      title: c.name,
      subtitle: c.symbol.toUpperCase(),
      logoUrl: c.logoUrl,
      href: `/${locale}/coin/${c.slug}`,
    })),
    ...exchanges.map((e) => ({
      kind: "exchange" as const,
      id: e.id,
      title: e.name,
      subtitle: e.country ?? null,
      logoUrl: e.logoUrl,
      href: `/${locale}/exchanges/${e.id}`,
    })),
    ...fintechs.map((f) => ({
      kind: "fintech" as const,
      id: f.id,
      title: f.displayName,
      subtitle: f.countryCode,
      logoUrl: f.logoUrl,
      href: `/${locale}/fintech/${f.slug}`,
    })),
    ...companies.map((c) => ({
      kind: "company" as const,
      id: c.id,
      title: c.displayName,
      subtitle: c.country ?? c.countryCode ?? null,
      logoUrl: c.logoUrl,
      href: `/${locale}/companies/${c.id}`,
    })),
  ];

  return NextResponse.json(
    { hits },
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * Код в строке поиска (слайс JV): номер позиции и штрихкод ведут на саму позицию, начало
 * кода класса — на ветку каталога. Не код — `null`, и поиск идёт по словам как прежде.
 */
async function searchByCode(q: string, locale: string): Promise<Hit[] | null> {
  const coded = await codeQueryWhere(q);
  if (!coded) return null;
  const hits: Hit[] = [];
  const prefix = parseTccQuery(q);
  if (prefix && !prefix.startsWith("C")) {
    const node = await prisma.rubric.findUnique({ where: { tccCode: prefix.padEnd(9, "0") }, select: { names: true } });
    hits.push({
      kind: "class",
      id: prefix,
      title: formatTcc(prefix.padEnd(9, "0")),
      subtitle: (() => { const n = node ? parseRubricNames(node.names) : null; return n ? rubricName(n, locale) : null; })(),
      logoUrl: null,
      href: `/${locale}/products?class=${prefix}`,
    });
  } else if (prefix) {
    hits.push({ kind: "class", id: prefix, title: formatTcc(prefix.padEnd(9, "0")), subtitle: null, logoUrl: null, href: `/${locale}/products?class=${prefix}` });
  }
  const products = await prisma.product.findMany({
    where: { ...VISIBLE_PRODUCT, ...(coded.exact ? {} : { parentId: null }), AND: [coded.where] },
    select: { id: true, slug: true, name: true, brand: true, trientesNo: true },
    orderBy: { updatedAt: "desc" },
    take: PER_GROUP,
  });
  for (const p of products) {
    hits.push({
      kind: "product",
      id: p.id,
      title: p.name,
      subtitle: [p.brand, formatTrientesNo(p.trientesNo)].filter(Boolean).join(" · "),
      logoUrl: null,
      href: `/${locale}/product/${p.slug}`,
    });
  }
  return hits;
}
