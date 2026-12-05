-- Слайс DU: массовая загрузка номенклатуры (ТЗ WPP 12.2). Аддитивная миграция:
-- артикул продавца у предложения и две таблицы пакета загрузки.

CREATE TYPE "ProductImportStatus" AS ENUM ('PARSED', 'APPLIED', 'CANCELLED');
CREATE TYPE "ImportRowMatch" AS ENUM ('SLUG', 'GTIN', 'SKU', 'NAME', 'NEW', 'ERROR');
CREATE TYPE "ImportRowDecision" AS ENUM ('PENDING', 'ATTACH', 'CREATE', 'SKIP');

ALTER TABLE "ProductOffer" ADD COLUMN "sku" TEXT;
CREATE UNIQUE INDEX "ProductOffer_companyId_sku_key" ON "ProductOffer"("companyId", "sku");

CREATE TABLE "ProductImport" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "createdById" TEXT,
    "fileName" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "status" "ProductImportStatus" NOT NULL DEFAULT 'PARSED',
    "consentVersion" TEXT,
    "signedById" TEXT,
    "signedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductImport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProductImport_companyId_createdAt_idx" ON "ProductImport"("companyId", "createdAt");

CREATE TABLE "ProductImportRow" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "raw" JSONB NOT NULL,
    "match" "ImportRowMatch" NOT NULL,
    "productId" TEXT,
    "candidates" JSONB,
    "error" TEXT,
    "decision" "ImportRowDecision" NOT NULL DEFAULT 'PENDING',
    "appliedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "resultProductId" TEXT,
    CONSTRAINT "ProductImportRow_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductImportRow_importId_lineNo_key" ON "ProductImportRow"("importId", "lineNo");
CREATE INDEX "ProductImportRow_importId_match_idx" ON "ProductImportRow"("importId", "match");

ALTER TABLE "ProductImport" ADD CONSTRAINT "ProductImport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductImport" ADD CONSTRAINT "ProductImport_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductImport" ADD CONSTRAINT "ProductImport_signedById_fkey" FOREIGN KEY ("signedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductImportRow" ADD CONSTRAINT "ProductImportRow_importId_fkey" FOREIGN KEY ("importId") REFERENCES "ProductImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductImportRow" ADD CONSTRAINT "ProductImportRow_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
