import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canSeeSection } from "@/lib/business";
import { can } from "@/lib/company-team/permissions";
import { prisma } from "@/lib/prisma";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ImportWizard, type ImportBatchView } from "@/components/product/import-wizard";

export const dynamic = "force-dynamic";

/**
 * Массовая загрузка номенклатуры (ТЗ WPP 12.2), слайс DU.
 *
 * Открыт раздел тому, кто видит «Товары», но загружает и выгружает только право
 * `products: EDIT`: вынос и ввоз данных пачкой — другое действие, чем взгляд на экран
 * (решение CL об экспорте чеков).
 */
export default async function ProductImportPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetImport");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "products")) notFound();
  if (!can(permissions, "products", "EDIT")) notFound();

  const batchRow = await prisma.productImport.findFirst({
    where: { companyId: company.id, status: { in: ["PARSED", "APPLIED"] } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      fileName: true,
      status: true,
      signedAt: true,
      rows: {
        orderBy: { lineNo: "asc" },
        select: {
          id: true,
          lineNo: true,
          match: true,
          decision: true,
          raw: true,
          error: true,
          outcome: true,
          appliedAt: true,
          candidates: true,
          product: { select: { name: true, slug: true } },
        },
      },
    },
  });

  const batch: ImportBatchView | null = batchRow
    ? {
        id: batchRow.id,
        fileName: batchRow.fileName,
        status: batchRow.status as "PARSED" | "APPLIED",
        signed: batchRow.signedAt !== null,
        rows: batchRow.rows.map((r) => {
          const raw = (r.raw ?? {}) as Record<string, string>;
          return {
            id: r.id,
            lineNo: r.lineNo,
            match: r.match,
            decision: r.decision,
            // Строка как пришла: по ней человек узнаёт свою позицию, даже когда разбор
            // отказал и полей паспорта у неё нет.
            name: raw.name ?? "",
            sku: raw.sku ?? "",
            gtin: raw.gtin ?? "",
            price: raw.price ?? "",
            error: r.error,
            outcome: r.outcome,
            applied: r.appliedAt !== null,
            productName: r.product?.name ?? null,
            productSlug: r.product?.slug ?? null,
            candidates: Array.isArray(r.candidates)
              ? (r.candidates as { id: string; slug: string; name: string; score: number }[])
              : [],
          };
        }),
      }
    : null;

  const listed = company.status === "APPROVED" && !company.suspendedAt;

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={`/${locale}/cabinet/companies/${company.id}/products`} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{t("title")}</h1>
        <p className="text-muted text-sm">{t("subtitle")}</p>
      </header>

      {!listed ? <p className="text-sm text-muted border border-hairline rounded-md p-3 mb-6">{t("notListed")}</p> : null}

      <ImportWizard
        companyId={company.id}
        locale={locale}
        batch={batch}
        canPrice={can(permissions, "pricing", "EDIT")}
        listed={listed}
      />
    </main>
  );
}
