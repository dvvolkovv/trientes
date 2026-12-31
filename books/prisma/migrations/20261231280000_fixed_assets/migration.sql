-- CreateEnum
CREATE TYPE "FixedAssetStatus" AS ENUM ('ACTIVE', 'DISPOSED');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "assetSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "FixedAsset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "inventoryNo" TEXT,
    "acquiredOn" DATE NOT NULL,
    "inServiceOn" DATE NOT NULL,
    "cost" DECIMAL(38,18) NOT NULL,
    "salvage" DECIMAL(38,18) NOT NULL DEFAULT 0,
    "lifeMonths" INTEGER NOT NULL,
    "priorDepreciation" DECIMAL(38,18) NOT NULL DEFAULT 0,
    "acquisitionEntryId" TEXT,
    "status" "FixedAssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "disposedOn" DATE,
    "disposalEntryId" TEXT,
    "disposalDepreciation" DECIMAL(38,18),
    "disposalNote" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FixedAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetDepreciation" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "amount" DECIMAL(38,18) NOT NULL,
    "entryId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssetDepreciation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FixedAsset_tenantId_status_idx" ON "FixedAsset"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FixedAsset_tenantId_number_key" ON "FixedAsset"("tenantId", "number");

-- CreateIndex
CREATE INDEX "AssetDepreciation_tenantId_month_idx" ON "AssetDepreciation"("tenantId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "AssetDepreciation_assetId_month_key" ON "AssetDepreciation"("assetId", "month");

-- AddForeignKey
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetDepreciation" ADD CONSTRAINT "AssetDepreciation_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "FixedAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

