import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { readBlockVersions } from "@/lib/products/approval-read";
import { toCsv } from "@/lib/reports/csv";
import { stewardCompanyId } from "@/lib/products/notify";
import { canonicalJson } from "@/lib/products/approval";

/**
 * Выгрузка журнала версий блоков для аудита (ТЗ WPP 13.3: «журнал выгружается для
 * аудита»), слайс EE.
 *
 * Смотрит журнал участник с правом `products: VIEW`, **выгружает** — с `EDIT`: вынос
 * данных за пределы платформы это другое действие, и каждая выгрузка ложится в журнал
 * предприятия (дословно решение CL). Столбцы по-английски и теми же именами, что в
 * прочих выгрузках: один словарь на файл и на интеграцию.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ productId: string }> }) {
  const { productId } = await ctx.params;
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ ok: false, reason: "unauth" }, { status: 401 });

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: { id: true, slug: true, ownerCompanyId: true, createdByCompanyId: true },
  });
  if (!product) return NextResponse.json({ ok: false, reason: "not_found" }, { status: 404 });

  // Выгружает команда стюарда или подключённый участник — те же, кто видит журнал.
  const candidates = [stewardCompanyId(product)].filter(Boolean) as string[];
  const memberCompanies = await prisma.productMember.findMany({
    where: { productId, revokedAt: null },
    select: { companyId: true },
  });
  const allowed = new Set([...candidates, ...memberCompanies.map((m) => m.companyId)]);
  const membership = await prisma.companyMember.findFirst({
    where: { userId, companyId: { in: [...allowed] } },
    select: {
      companyId: true,
      role: true,
      teamRole: { select: { permissions: true } },
      company: { select: { deletedAt: true } },
    },
  });
  if (!membership || membership.company.deletedAt) {
    return NextResponse.json({ ok: false, reason: "forbidden" }, { status: 403 });
  }
  const permissions = permissionsFor({
    role: membership.role,
    rolePermissions: membership.teamRole ? parsePermissions(membership.teamRole.permissions) : null,
  });
  if (!can(permissions, "products", "EDIT")) {
    return NextResponse.json({ ok: false, reason: "forbidden" }, { status: 403 });
  }

  const versions = await readBlockVersions(productId, 1000);
  const rows = versions.map((v) => ({
    block: v.block,
    version: String(v.version),
    locked_at: v.createdAt.toISOString(),
    author: v.authorName,
    company: v.companyName ?? "",
    ai_verdict: v.aiVerdict ?? "",
    approvals: v.approvals
      .map((a) => `step ${a.step}: ${a.name} ${a.decision}${a.comment ? ` (${a.comment})` : ""}`)
      .join(" | "),
    hash: v.hash,
    prev_hash: v.prevHash ?? "",
    snapshot: canonicalJson(v.snapshot),
  }));

  await logCompanyAction({
    companyId: membership.companyId,
    actorUserId: userId,
    action: "BLOCK_VERSIONS_EXPORTED",
    subject: product.slug,
    meta: { versions: rows.length },
  });

  const columns = [
    "block",
    "version",
    "locked_at",
    "author",
    "company",
    "ai_verdict",
    "approvals",
    "hash",
    "prev_hash",
    "snapshot",
  ] as const;
  const file = toCsv([[...columns], ...rows.map((r) => columns.map((c) => r[c]))]);
  return new NextResponse(file, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="trientes-${product.slug}-block-versions.csv"`,
      "cache-control": "no-store",
    },
  });
}
