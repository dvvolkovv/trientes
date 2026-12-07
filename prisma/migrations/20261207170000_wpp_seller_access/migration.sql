-- Разрешение производителя на продажу (ТЗ WPP 9.2, слайс EF).
-- Аддитивно: ни одной существующей строки не переписывает. Умолчание режима —
-- OPEN, то есть поведение до слайса: политика каталога (решение BB) не меняется
-- молча, режим включает хозяин паспорта для себя.

CREATE TYPE "SellerAccessMode" AS ENUM ('OPEN', 'ON_REQUEST', 'AUTHORIZED');
CREATE TYPE "SellerAccessStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "Product" ADD COLUMN "sellerAccess" "SellerAccessMode" NOT NULL DEFAULT 'OPEN';
ALTER TABLE "Company" ADD COLUMN "sellerAccessDefault" "SellerAccessMode" NOT NULL DEFAULT 'OPEN';
ALTER TABLE "ProductOffer" ADD COLUMN "accessRevokedAt" TIMESTAMP(3);

CREATE TABLE "SellerAccessRequest" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestedById" TEXT,
    "price" DECIMAL(18,2),
    "currency" TEXT,
    "unit" TEXT,
    "cashbackPercent" DECIMAL(5,2),
    "note" TEXT,
    "status" "SellerAccessStatus" NOT NULL DEFAULT 'PENDING',
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decisionReason" TEXT,
    "conditions" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SellerAccessRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CompanyDealer" (
    "id" TEXT NOT NULL,
    "ownerCompanyId" TEXT NOT NULL,
    "dealerCompanyId" TEXT NOT NULL,
    "note" TEXT,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyDealer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SellerAccessRequest_productId_companyId_key" ON "SellerAccessRequest"("productId", "companyId");
CREATE INDEX "SellerAccessRequest_productId_status_idx" ON "SellerAccessRequest"("productId", "status");
CREATE INDEX "SellerAccessRequest_companyId_createdAt_idx" ON "SellerAccessRequest"("companyId", "createdAt");
CREATE UNIQUE INDEX "CompanyDealer_ownerCompanyId_dealerCompanyId_key" ON "CompanyDealer"("ownerCompanyId", "dealerCompanyId");
CREATE INDEX "CompanyDealer_dealerCompanyId_idx" ON "CompanyDealer"("dealerCompanyId");
CREATE INDEX "ProductOffer_accessRevokedAt_idx" ON "ProductOffer"("accessRevokedAt");

ALTER TABLE "SellerAccessRequest" ADD CONSTRAINT "SellerAccessRequest_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SellerAccessRequest" ADD CONSTRAINT "SellerAccessRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SellerAccessRequest" ADD CONSTRAINT "SellerAccessRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SellerAccessRequest" ADD CONSTRAINT "SellerAccessRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CompanyDealer" ADD CONSTRAINT "CompanyDealer_ownerCompanyId_fkey" FOREIGN KEY ("ownerCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyDealer" ADD CONSTRAINT "CompanyDealer_dealerCompanyId_fkey" FOREIGN KEY ("dealerCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyDealer" ADD CONSTRAINT "CompanyDealer_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
