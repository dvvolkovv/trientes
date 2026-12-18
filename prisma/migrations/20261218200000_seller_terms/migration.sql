-- Правила продажи продавца: пункты у предприятия и опубликованные версии документа.
-- Аддитивно, без бэкфилла: версий правил не было, и объявить нынешние поля
-- опубликованной версией задним числом значило бы придумать согласие, которого
-- никто не давал (прецеденты AR, DR, DV, EI).

ALTER TABLE "Company" ADD COLUMN "saleTermsItems" JSONB;

CREATE TABLE "CompanyTerms" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "language" TEXT NOT NULL,
    "country" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedById" TEXT,

    CONSTRAINT "CompanyTerms_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanyTerms_companyId_version_key" ON "CompanyTerms"("companyId", "version");
CREATE INDEX "CompanyTerms_companyId_publishedAt_idx" ON "CompanyTerms"("companyId", "publishedAt");

ALTER TABLE "CompanyTerms" ADD CONSTRAINT "CompanyTerms_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyTerms" ADD CONSTRAINT "CompanyTerms_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Sale" ADD COLUMN "termsVersion" INTEGER;
ALTER TABLE "ShopOrder" ADD COLUMN "termsVersion" INTEGER;
