import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { BRAND_QR_SELECT, brandQrOf } from "@/lib/brand-qr";
import { brandQrDrawing } from "@/lib/brand-qr-draw";
import { ogLogoSource } from "@/lib/og-logo";
import { SUPPORTED_LOCALES } from "@/lib/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Наклейка на стойку: код витрины предприятия фирменным видом, одним файлом SVG
 * (ТЗ «скачать для печати… наклейка на стойку, плакат»).
 *
 * **SVG, а не PNG и PDF:** своего растеризатора на машине нет (решение HC о PDF и
 * правило BB), а SVG печатает любой браузер без потери в качестве — для наклейки это
 * ровно то, что нужно. Логотип уходит внутрь файла **data URI**: наклейку печатают с
 * чужого компьютера, и ссылка на наш `/uploads/` там не откроется.
 *
 * Код ведёт на витрину предприятия, а не на произвольный текст из параметра: иначе
 * любой мог бы собрать фирменный код чужого магазина со своим адресом внутри.
 */
export async function GET(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return new Response("unauth", { status: 401 });

  const url = new URL(req.url);
  const companyId = url.searchParams.get("companyId") ?? "";
  if (!companyId) return new Response("company_required", { status: 400 });
  const raw = url.searchParams.get("locale") ?? "en";
  const locale = (SUPPORTED_LOCALES as readonly string[]).includes(raw) ? raw : "en";

  const gate = await editorCompany(companyId, userId);
  if (!gate || !gate.permissions.promos) return new Response("forbidden", { status: 403 });

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true, displayName: true, ...BRAND_QR_SELECT },
  });
  if (!company) return new Response("not_found", { status: 404 });

  const brand = brandQrOf(company);
  const origin = (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");
  const target = `${origin}/${locale}/companies/${company.id}`;
  const drawing = brandQrDrawing(target, brand);
  if (!drawing) return new Response("too_long", { status: 400 });

  const logoHref = brand.logoUrl ? await ogLogoSource(brand.logoUrl) : null;
  const caption = brand.caption ?? company.displayName;
  const pad = 2;
  const width = drawing.side + pad * 2;
  const captionTop = drawing.side + pad + 2.2;
  const height = captionTop + 3.4;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${height}" width="${width * 12}" height="${height * 12}" shape-rendering="crispEdges">
<rect width="${width}" height="${height}" fill="#ffffff"/>
<g transform="translate(${pad} ${pad})">
<path d="${drawing.body}" fill="${brand.color}"/>
${drawing.corners ? `<path d="${drawing.corners}" fill="${brand.cornerColor ?? brand.color}"/>` : ""}
${
    drawing.logo && logoHref
      ? `<image xlink:href="${logoHref}" href="${logoHref}" x="${drawing.logo.x + drawing.logo.pad}" y="${drawing.logo.y + drawing.logo.pad}" width="${drawing.logo.side - drawing.logo.pad * 2}" height="${drawing.logo.side - drawing.logo.pad * 2}" preserveAspectRatio="xMidYMid meet"/>`
      : ""
  }
</g>
<text x="${width / 2}" y="${captionTop}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="2.2" font-weight="600" fill="#111111" shape-rendering="geometricPrecision">${esc(caption)}</text>
</svg>
`;

  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "content-disposition": `attachment; filename="trientes-qr-${company.id}.svg"`,
      "cache-control": "no-store",
    },
  });
}
