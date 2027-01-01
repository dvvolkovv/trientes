-- AlterTable
ALTER TABLE "CountryPack" ADD COLUMN     "taxCodes" JSONB;

-- AlterTable
ALTER TABLE "Line" ADD COLUMN     "taxCode" TEXT;

-- CreateTable
CREATE TABLE "TenantTaxCode" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "data" JSONB,
    "disabled" BOOLEAN NOT NULL DEFAULT false,
    "setBy" TEXT,
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantTaxCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TenantTaxCode_tenantId_code_key" ON "TenantTaxCode"("tenantId", "code");

-- AddForeignKey
ALTER TABLE "TenantTaxCode" ADD CONSTRAINT "TenantTaxCode_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

