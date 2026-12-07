import { readPublicProduct } from "@/lib/public-api/read";
import { productJsonLd } from "@/lib/public-api/product-view";
import { publicError, publicJson, publicRate } from "@/lib/public-api/rate";
import { DEFAULT_LOCALE, pickLocale } from "@/lib/locales";
import { COUNTRIES } from "@/lib/countries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/**
 * `GET /api/public/v1/products/<slug|id|gtin>` — паспорт целиком (ТЗ 16.1, слайс EM).
 *
 * Три ключа опознания лестницей: внешняя система знает товар тем ключом, который у неё
 * есть — нашим адресом, нашим номером или штрихкодом с упаковки.
 *
 * `?format=jsonld` — тот же паспорт как schema.org Product (ТЗ 16.3). Собирает его та же
 * функция, что ставит разметку на страницу: один автор того, что публично.
 *
 * `?country=XX` — страна покупателя: условия предложения по стране (слайс EI) считает та
 * же функция, что на странице. Гео-IP базы у нас нет, и угадывать страну мы не станем
 * (решение EI): не назвали — считаем по умолчанию ведущего предложения.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const verdict = await publicRate(req);
  if (!verdict.ok) return publicError(429, "rate_limited", verdict);

  const { id } = await ctx.params;
  const url = new URL(req.url);
  const countryRaw = (url.searchParams.get("country") ?? "").trim().toUpperCase();
  const country = COUNTRIES.some((c) => c.code === countryRaw) ? countryRaw : null;

  const product = await readPublicProduct({
    ref: id,
    origin: ORIGIN,
    locale: pickLocale(url.searchParams.get("locale") ?? DEFAULT_LOCALE),
    country,
  });
  if (!product) return publicError(404, "not_found", verdict);

  if (url.searchParams.get("format") === "jsonld") return publicJson(productJsonLd(product), verdict);
  return publicJson({ country, product }, verdict);
}
