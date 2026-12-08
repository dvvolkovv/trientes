-- Заявка на закупку (ТЗ WPP 15.5, слайс EV). Аддитивно и без бэкфилла: срока поставки,
-- кратности упаковки и ответственных у живых правил не было, и приписать их задним
-- числом значило бы придумать факт.

CREATE TYPE "SupplyScope" AS ENUM ('PRODUCT', 'CATEGORY', 'WAREHOUSE');

ALTER TABLE "ReorderRule" ADD COLUMN "leadTimeDays" INTEGER;
ALTER TABLE "ReorderRule" ADD COLUMN "packSize" DECIMAL(18,3);

ALTER TABLE "SupplyOrderLine" ADD COLUMN "autoReason" JSONB;
ALTER TABLE "SupplyOrderLine" ADD COLUMN "suggestedQty" DECIMAL(18,3);
ALTER TABLE "SupplyOrderLine" ADD COLUMN "suggestReason" JSONB;

ALTER TABLE "SupplyOrder" ADD COLUMN "assigneeId" TEXT;
ALTER TABLE "SupplyOrder" ADD COLUMN "approvalRequestedAt" TIMESTAMP(3);
ALTER TABLE "SupplyOrder" ADD COLUMN "approvalRequestedById" TEXT;
ALTER TABLE "SupplyOrder" ADD COLUMN "approvedAt" TIMESTAMP(3);
ALTER TABLE "SupplyOrder" ADD COLUMN "approvedById" TEXT;
ALTER TABLE "SupplyOrder" ADD COLUMN "approvalDeclinedAt" TIMESTAMP(3);
ALTER TABLE "SupplyOrder" ADD COLUMN "approvalDeclineReason" TEXT;

ALTER TABLE "Company" ADD COLUMN "supplyApprovalLimit" DECIMAL(18,2);
ALTER TABLE "Company" ADD COLUMN "supplyApprovalCurrency" TEXT;

CREATE INDEX "SupplyOrder_assigneeId_status_idx" ON "SupplyOrder"("assigneeId", "status");

ALTER TABLE "SupplyOrder" ADD CONSTRAINT "SupplyOrder_assigneeId_fkey"
  FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupplyOrder" ADD CONSTRAINT "SupplyOrder_approvalRequestedById_fkey"
  FOREIGN KEY ("approvalRequestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupplyOrder" ADD CONSTRAINT "SupplyOrder_approvedById_fkey"
  FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "SupplyResponsible" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "scope" "SupplyScope" NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SupplyResponsible_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplyResponsible_companyId_scope_scopeKey_key"
  ON "SupplyResponsible"("companyId", "scope", "scopeKey");
CREATE INDEX "SupplyResponsible_companyId_userId_idx"
  ON "SupplyResponsible"("companyId", "userId");

ALTER TABLE "SupplyResponsible" ADD CONSTRAINT "SupplyResponsible_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplyResponsible" ADD CONSTRAINT "SupplyResponsible_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
