import { formatTcc } from "@/lib/classification/tcc";
import { readCatalog } from "@/lib/products/read";
import { readRubricTree } from "@/lib/rubrics/read";
import { findRubricById, findRubricBySlug, resolveRubricFilter, rubricFields } from "@/lib/rubrics/tree";
import { catalogTemplateFields, parseCatalogFilters } from "@/lib/products/filters";
import { FORMAT_ORDER } from "@/lib/products/formats";
import { publicError, publicJson, publicRate } from "@/lib/public-api/rate";
import { gs1DigitalLink } from "@/lib/public-api/gs1";
import type { PublicCatalogRow } from "@/lib/public-api/product-view";
import { DEFAULT_LOCALE, pickLocale } from "@/lib/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";
const PAGE_MAX = 50;

/**
 * `GET /api/public/v1/products` — поиск паспортов (ТЗ 16.1, слайс EM).
 *
 * **Без ключа**: так в ТЗ 16.2, и те же сведения отдаёт страница каталога — просить за
 * них регистрацию значило бы брать плату за уже открытое. Мера частоты — по адресу.
 *
 * Отбор идёт **той же** `readCatalog`, что рисует `/products`: видимость (черновик, снятый
 * надзором, слитый, удалённый), правило «в каталоге только модели» и поиск по штрихкоду
 * у неё уже есть, и вторая копия разошлась бы с первой (урок BX).
 */
export async function GET(req: Request) {
  const verdict = await publicRate(req);
  if (!verdict.ok) return publicError(429, "rate_limited", verdict);

  const url = new URL(req.url);
  const locale = pickLocale(url.searchParams.get("locale") ?? DEFAULT_LOCALE);
  const limitRaw = Number(url.searchParams.get("limit") ?? 24);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), PAGE_MAX) : 24;
  const pageRaw = Number(url.searchParams.get("page") ?? 1);
  const page = Number.isFinite(pageRaw) ? Math.max(Math.trunc(pageRaw), 1) : 1;

  // Отбор по рубрике — тот же, что на странице каталога (DX): раздел означает «все его
  // направления», направление — себя, стиль — паспорта направления с этим стилем. Своего
  // правила тут не заводим: вторая копия разошлась бы с первой (урок BX, болезнь AU).
  // Выдуманный ключ отбором не считается (правило DC), а не отвечает пустым списком.
  const rubricSlug = url.searchParams.get("rubric");
  const rubricTree = rubricSlug ? await readRubricTree() : [];
  const rubricFilter = rubricSlug ? resolveRubricFilter(rubricTree, rubricSlug) : null;
  const picked = rubricSlug ? findRubricBySlug(rubricTree, rubricSlug) : null;
  const direction =
    picked?.level === "DIRECTION" ? picked : picked?.level === "STYLE" ? findRubricById(rubricTree, picked.parentId) : null;

  // Поля шаблона для отбора берутся из того же набора, что на странице каталога (EB).
  const params: Record<string, string | string[] | undefined> = {};
  url.searchParams.forEach((value, key) => {
    params[key] = value;
  });
  const formatRaw = url.searchParams.get("format");
  const templateFields = catalogTemplateFields({
    kind: url.searchParams.get("kind"),
    format: FORMAT_ORDER.find((f) => f === formatRaw) ?? null,
    category: url.searchParams.get("category"),
    rubricFields: direction ? rubricFields(direction) : [],
  });

  const result = await readCatalog({
    q: url.searchParams.get("q") ?? undefined,
    category: url.searchParams.get("category") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    rubric: rubricFilter,
    // Начало кода класса Trientes (слайс JV): `?class=G01.001` — весь чай.
    classCode: url.searchParams.get("class"),
    page,
    // Фильтры вида, языка, цены и кэшбэка — те же, что у страницы каталога (слайс EB):
    // негодное значение там «без отбора», а не пустой список (правило DC).
    filters: parseCatalogFilters(params, templateFields),
  });

  const rows: PublicCatalogRow[] = result.rows.slice(0, limit).map((row) => ({
    id: row.id,
    slug: row.slug,
    url: `${ORIGIN}/${locale}/product/${row.defaultSlug ?? row.slug}`,
    gtin: row.gtin,
    gs1_digital_link: gs1DigitalLink(ORIGIN, row.gtin),
    name: row.name,
    brand: row.brand,
    kind: row.kind,
    category: row.category,
    photo_url: row.photoUrl ? `${ORIGIN}${row.photoUrl}` : null,
    variant_count: row.variantCount,
    formats: [...row.formats],
    lifecycle: row.lifecycle,
    rubric_id: row.rubricId,
    trientes_id: row.trientesId,
    tcc: row.tcc ? formatTcc(row.tcc) : null,
  }));

  return publicJson(
    {
      total: result.total,
      page: result.page,
      pages: result.pages,
      // Страница каталога отдаёт 24 строки; `limit` только сужает ответ, а не расширяет
      // окно — иначе внешняя система читала бы страницы с перекрытием.
      limit,
      products: rows,
    },
    verdict,
  );
}
