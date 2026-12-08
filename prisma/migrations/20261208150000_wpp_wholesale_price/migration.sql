-- Оптовый прайс производителя и согласование особой цены (ТЗ WPP 18, слайс EQ).
-- Аддитивная миграция: ни одной строки не переписывает. Бэкфилла нет — прайсов у нас не
-- было, и приписать паспортам цены задним числом значило бы придумать факт (прецеденты
-- AR, DR, DV, EI).

CREATE TYPE "WholesaleScope" AS ENUM ('ALL', 'DEALERS', 'COMPANY');
CREATE TYPE "PriceRequestStatus" AS ENUM ('OPEN', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');
CREATE TYPE "PriceSide" AS ENUM ('BUYER', 'OWNER');

ALTER TABLE "Product" ADD COLUMN "rrpPrice" DECIMAL(18,2);
ALTER TABLE "Product" ADD COLUMN "rrpCurrency" TEXT;

ALTER TABLE "SupplyOrderLine" ADD COLUMN "wholesalePriceId" TEXT;

CREATE TABLE "PriceRequest" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "buyerCompanyId" TEXT NOT NULL,
  "ownerCompanyId" TEXT NOT NULL,
  "qty" DECIMAL(18,3),
  "countries" TEXT[],
  "validTo" TIMESTAMP(3),
  "status" "PriceRequestStatus" NOT NULL DEFAULT 'OPEN',
  "lastSide" "PriceSide" NOT NULL DEFAULT 'BUYER',
  "decidedAt" TIMESTAMP(3),
  "decidedById" TEXT,
  "decisionReason" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PriceRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PriceRequestRound" (
  "id" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "side" "PriceSide" NOT NULL,
  "price" DECIMAL(18,2),
  "currency" TEXT,
  "qty" DECIMAL(18,3),
  "validTo" TIMESTAMP(3),
  "note" TEXT,
  "authorId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PriceRequestRound_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WholesalePrice" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "ownerCompanyId" TEXT NOT NULL,
  "scope" "WholesaleScope" NOT NULL DEFAULT 'ALL',
  "buyerCompanyId" TEXT,
  "country" TEXT,
  "minQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
  "price" DECIMAL(18,2),
  "currency" TEXT,
  "discountPercent" DECIMAL(5,2),
  "unit" TEXT NOT NULL DEFAULT 'pcs',
  "validFrom" TIMESTAMP(3),
  "validTo" TIMESTAMP(3),
  "note" TEXT,
  "requestId" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WholesalePrice_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PriceRequest_productId_status_idx" ON "PriceRequest"("productId", "status");
CREATE INDEX "PriceRequest_buyerCompanyId_status_idx" ON "PriceRequest"("buyerCompanyId", "status");
CREATE INDEX "PriceRequest_ownerCompanyId_status_idx" ON "PriceRequest"("ownerCompanyId", "status");
CREATE INDEX "PriceRequestRound_requestId_createdAt_idx" ON "PriceRequestRound"("requestId", "createdAt");
CREATE UNIQUE INDEX "WholesalePrice_requestId_key" ON "WholesalePrice"("requestId");
CREATE INDEX "WholesalePrice_productId_scope_idx" ON "WholesalePrice"("productId", "scope");
CREATE INDEX "WholesalePrice_buyerCompanyId_idx" ON "WholesalePrice"("buyerCompanyId");
CREATE INDEX "WholesalePrice_ownerCompanyId_idx" ON "WholesalePrice"("ownerCompanyId");

ALTER TABLE "PriceRequest" ADD CONSTRAINT "PriceRequest_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceRequest" ADD CONSTRAINT "PriceRequest_buyerCompanyId_fkey" FOREIGN KEY ("buyerCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceRequest" ADD CONSTRAINT "PriceRequest_ownerCompanyId_fkey" FOREIGN KEY ("ownerCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceRequest" ADD CONSTRAINT "PriceRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PriceRequest" ADD CONSTRAINT "PriceRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PriceRequestRound" ADD CONSTRAINT "PriceRequestRound_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PriceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceRequestRound" ADD CONSTRAINT "PriceRequestRound_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WholesalePrice" ADD CONSTRAINT "WholesalePrice_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WholesalePrice" ADD CONSTRAINT "WholesalePrice_ownerCompanyId_fkey" FOREIGN KEY ("ownerCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WholesalePrice" ADD CONSTRAINT "WholesalePrice_buyerCompanyId_fkey" FOREIGN KEY ("buyerCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WholesalePrice" ADD CONSTRAINT "WholesalePrice_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PriceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WholesalePrice" ADD CONSTRAINT "WholesalePrice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupplyOrderLine" ADD CONSTRAINT "SupplyOrderLine_wholesalePriceId_fkey" FOREIGN KEY ("wholesalePriceId") REFERENCES "WholesalePrice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
