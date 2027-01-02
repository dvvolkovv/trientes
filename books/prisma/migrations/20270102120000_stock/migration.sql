-- CreateEnum
CREATE TYPE "StockDocKind" AS ENUM ('RECEIPT', 'ISSUE', 'TRANSFER', 'COUNT');

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "warehouseId" TEXT;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "trackStock" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "stockDocSeq" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "stockMethod" "CryptoCostMethod" NOT NULL DEFAULT 'AVERAGE';

-- CreateTable
CREATE TABLE "StockDoc" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" "StockDocKind" NOT NULL,
    "date" DATE NOT NULL,
    "warehouseId" TEXT,
    "toWarehouseId" TEXT,
    "account" TEXT,
    "reason" TEXT,
    "note" TEXT,
    "entryId" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reverseEntryId" TEXT,
    "reverseReason" TEXT,
    "byName" TEXT,
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockDoc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockDocLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "n" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(38,6) NOT NULL,
    "cost" DECIMAL(38,4) NOT NULL,
    "counted" DECIMAL(38,6),
    "booked" DECIMAL(38,6),

    CONSTRAINT "StockDocLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockDoc_tenantId_date_idx" ON "StockDoc"("tenantId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "StockDoc_tenantId_number_key" ON "StockDoc"("tenantId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "StockDoc_tenantId_externalId_key" ON "StockDoc"("tenantId", "externalId");

-- CreateIndex
CREATE INDEX "StockDocLine_docId_idx" ON "StockDocLine"("docId");

-- AddForeignKey
ALTER TABLE "StockDoc" ADD CONSTRAINT "StockDoc_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockDocLine" ADD CONSTRAINT "StockDocLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "StockDoc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockDocLine" ADD CONSTRAINT "StockDocLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

