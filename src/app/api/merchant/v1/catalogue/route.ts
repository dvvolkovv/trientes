import { apiError, apiJson, authenticateApi } from "@/lib/merchant-api/auth";
import { readCompanyCatalogue } from "@/lib/products/import/export-read";
import { catalogCsv } from "@/lib/products/import/export";
import { logCompanyAction } from "@/lib/company-team/journal";
import { MAX_IMPORT_ROWS } from "@/lib/products/import/rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * `GET /api/merchant/v1/catalogue` — выгрузка своей номенклатуры ключом (ТЗ 16.1 «импорт
 * и экспорт номенклатуры», слайс EM).
 *
 * Право `catalogue:read`: ключ без него получает 403 со своим кодом, а не пустой список —
 * иначе учётная система читала бы «у вас ничего нет» там, где ей просто не дали доступ.
 *
 * Два вида ответа: JSON для интеграции и `?format=csv` — **тот же файл**, что кабинетная
 * выгрузка DU, поэтому круг «выгрузил, поправил столбец, загрузил» замкнут и через API.
 *
 * Эта выгрузка **ложится в журнал предприятия** (`PRODUCTS_EXPORTED`): вынос данных за
 * пределы платформы — другое действие, чем чтение экрана (решение CL). Частые чтения
 * чеков и событий в журнал не пишутся: 600 запросов в час залили бы его так, что в нём не
 * стало бы видно работы людей (та же причина, по которой CO не пишет срабатывания правил).
 */
export async function GET(req: Request) {
  const auth = await authenticateApi(req, "catalogue:read");
  if (!auth.ok) return apiError(auth.status, auth.error);

  const url = new URL(req.url);
  const csv = url.searchParams.get("format") === "csv";
  const rows = await readCompanyCatalogue(auth.caller.companyId);
  const truncated = rows.length >= MAX_IMPORT_ROWS;

  await logCompanyAction({
    companyId: auth.caller.companyId,
    // Автор — ключ, а не человек: строку журнала подписывает имя ключа в `meta`.
    actorUserId: null,
    action: "PRODUCTS_EXPORTED",
    subject: `${rows.length}`,
    meta: { rows: rows.length, via: "api", keyId: auth.caller.keyId, format: csv ? "csv" : "json", truncated },
  });

  if (csv) {
    return new Response(catalogCsv(rows, { prices: true }), {
      status: 200,
      headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" },
    });
  }

  return apiJson({
    company: { id: auth.caller.companyId, name: auth.caller.companyName },
    // Потолок назван числом: молчаливое обрезание читалось бы как «это вся номенклатура»
    // (правило BK о названных вслух пределах).
    truncated,
    limit: MAX_IMPORT_ROWS,
    products: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      gtin: row.gtin,
      name: row.name,
      kind: row.kind,
      brand: row.brand,
      manufacturer: row.manufacturerName,
      category: row.category,
      language: row.language,
      published: row.published,
      description: row.description,
      usage: row.usage,
      ingredients: row.ingredients,
      attributes: row.attributes,
      offer: row.offer
        ? {
            sku: row.offer.sku,
            price: Number(row.offer.price),
            currency: row.offer.currency,
            unit: row.offer.unit,
            cashback_percent: row.offer.cashbackPercent === null ? null : Number(row.offer.cashbackPercent),
            tax_percent: row.offer.taxPercent === null ? null : Number(row.offer.taxPercent),
            sale_rules: row.offer.saleRules,
            online_url: row.offer.onlineUrl,
          }
        : null,
    })),
  });
}
