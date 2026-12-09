import { resolvePublicSlug } from "@/lib/public-api/read";
import { parseGs1Path } from "@/lib/public-api/gs1";
import { LOT_QUERY, normalizeLotQuery } from "@/lib/products/lot-check";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GS1 Digital Link (ТЗ 16.3, слайс EM): `/01/<GTIN>` — адрес, который печатают в QR-коде
 * на упаковке. Любой читатель ждёт по нему страницу товара, и мы её даём.
 *
 * Код **307, а не 308**: ссылка на GTIN постоянна, а состояние паспорта меняется —
 * снятый надзором (EH, BB) обязан отдавать 404, тогда как постоянный редирект браузер
 * кэширует навсегда (дословно разбор DY о виде по умолчанию).
 *
 * **Хвост `/10/<партия>` доезжает до страницы** (слайс FA): партии завёл EY, адресный
 * отзыв по кодам — EZ, поэтому обещание EM исполнено, и код с упаковки уходит в
 * `?lot=<код>` — там страница отвечает про **эту** партию. Серию (`/21/`) по-прежнему не
 * переносим: серийных номеров в данных нет ни одной строкой, и показать по ней нечего —
 * дверь к тому, чего нет, хуже её отсутствия (правило BI).
 */
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const link = parseGs1Path(path ?? []);
  // Негодный код — 404, а не поиск: «по этому коду есть паспорт» обещанием быть не должно.
  if (!link) return new Response("not found", { status: 404 });

  const slug = await resolvePublicSlug(link.gtin);
  if (!slug) return new Response("not found", { status: 404 });

  const locale = localeOf(req);
  const lot = normalizeLotQuery(link.qualifiers["10"]);
  const query = lot ? `?${LOT_QUERY}=${encodeURIComponent(lot)}` : "";
  return new Response(null, {
    status: 307,
    headers: {
      location: `/${locale}/product/${slug}${query}`,
      "cache-control": "no-store",
    },
  });
}

/** Язык — из `Accept-Language`, если он наш: по QR приходят с чужого телефона. */
function localeOf(req: Request): Locale {
  const header = req.headers.get("accept-language") ?? "";
  for (const chunk of header.split(",")) {
    const tag = chunk.split(";")[0]?.trim().toLowerCase();
    if (!tag) continue;
    const exact = SUPPORTED_LOCALES.find((l) => l.toLowerCase() === tag);
    if (exact) return exact;
    const base = tag.split("-")[0];
    const loose = SUPPORTED_LOCALES.find((l) => l.toLowerCase() === base);
    if (loose) return loose;
  }
  return DEFAULT_LOCALE;
}
