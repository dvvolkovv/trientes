import { NextResponse } from "next/server";
import { getViewerCompanyById } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { prisma } from "@/lib/prisma";
import { cleanAttributes } from "@/lib/products/rules";
import { catalogCsv, type ExportSource } from "@/lib/products/import/export";
import { templateCsv } from "@/lib/products/import/columns";
import { MAX_IMPORT_ROWS } from "@/lib/products/import/rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fileName(company: string, kind: string): string {
  const slug = company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "company";
  return `trientes-${slug}-${kind}.csv`;
}

/**
 * Шаблон и обратная выгрузка номенклатуры (ТЗ WPP 12.2), слайс DU.
 *
 * Формат один в обе стороны: `kind=template` отдаёт **только заголовок** (строка-пример
 * при первой же загрузке стала бы паспортом в облаке), `kind=catalog` — те же столбцы,
 * заполненные нынешними данными.
 *
 * Право — `products: EDIT`, как у импорта: вынос данных за пределы платформы это другое
 * действие, чем взгляд на экран (решение CL), и каждая выгрузка ложится в журнал. Цены
 * попадают в файл только при праве `pricing`: иначе столбцы пустые, и на экране это
 * сказано словами.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") === "template" ? "template" : "catalog";

  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });
  if (!company) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!can(permissions, "products", "EDIT")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  if (kind === "template") {
    return new NextResponse(templateCsv(), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${fileName(company.displayName, "template")}"`,
        "cache-control": "no-store",
      },
    });
  }

  const prices = can(permissions, "pricing", "VIEW");

  // Выгружаем то, что импорт умеет записать: позиции, которые предприятие продаёт, и
  // паспорта, которые оно завело или которыми владеет.
  const products = await prisma.product.findMany({
    where: {
      deletedAt: null,
      OR: [
        { offers: { some: { companyId: company.id } } },
        { createdByCompanyId: company.id },
        { ownerCompanyId: company.id },
      ],
    },
    orderBy: [{ name: "asc" }],
    take: MAX_IMPORT_ROWS,
    select: {
      slug: true,
      gtin: true,
      name: true,
      kind: true,
      brand: true,
      manufacturerName: true,
      category: true,
      language: true,
      description: true,
      usage: true,
      ingredients: true,
      attributes: true,
      offers: {
        where: { companyId: company.id },
        select: {
          sku: true,
          price: true,
          currency: true,
          unit: true,
          cashbackPercent: true,
          taxPercent: true,
          saleRules: true,
          onlineUrl: true,
        },
      },
    },
  });

  const rows: ExportSource[] = products.map((p) => {
    const offer = p.offers[0];
    return {
      slug: p.slug,
      gtin: p.gtin,
      name: p.name,
      kind: p.kind,
      brand: p.brand,
      manufacturerName: p.manufacturerName,
      category: p.category,
      language: p.language,
      description: p.description,
      usage: p.usage,
      ingredients: p.ingredients,
      attributes: cleanAttributes(p.attributes),
      offer: offer
        ? {
            sku: offer.sku,
            price: offer.price.toFixed(2),
            currency: offer.currency,
            unit: offer.unit,
            cashbackPercent: offer.cashbackPercent === null ? null : offer.cashbackPercent.toString(),
            taxPercent: offer.taxPercent === null ? null : offer.taxPercent.toString(),
            saleRules: offer.saleRules,
            onlineUrl: offer.onlineUrl,
          }
        : null,
    };
  });

  await logCompanyAction({
    companyId: company.id,
    actorUserId: userId,
    action: "PRODUCTS_EXPORTED",
    subject: `${rows.length}`,
    meta: { rows: rows.length, prices, truncated: rows.length >= MAX_IMPORT_ROWS },
  });

  return new NextResponse(catalogCsv(rows, { prices }), {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName(company.displayName, "catalog")}"`,
      ...(rows.length >= MAX_IMPORT_ROWS ? { "x-trientes-truncated": "1" } : {}),
      "cache-control": "no-store",
    },
  });
}
