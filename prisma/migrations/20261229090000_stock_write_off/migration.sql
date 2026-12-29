-- CreateEnum
CREATE TYPE "WriteOffStatus" AS ENUM ('PENDING', 'DONE', 'REJECTED');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "writeOffSeq" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "writeOffId" TEXT;

-- CreateTable
CREATE TABLE "StockWriteOff" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "lotId" TEXT,
    "qty" DECIMAL(18,3) NOT NULL,
    "reason" TEXT NOT NULL,
    "reasonNote" TEXT,
    "supplierId" TEXT,
    "unitCost" DECIMAL(18,6),
    "costCurrency" TEXT,
    "status" "WriteOffStatus" NOT NULL DEFAULT 'PENDING',
    "holdReason" TEXT,
    "createdById" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "soleSignOff" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockWriteOff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockWriteOff_companyId_status_idx" ON "StockWriteOff"("companyId", "status");

-- CreateIndex
CREATE INDEX "StockWriteOff_productId_idx" ON "StockWriteOff"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "StockWriteOff_companyId_number_key" ON "StockWriteOff"("companyId", "number");

-- CreateIndex
CREATE INDEX "StockMovement_writeOffId_idx" ON "StockMovement"("writeOffId");

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_writeOffId_fkey" FOREIGN KEY ("writeOffId") REFERENCES "StockWriteOff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "ProductLot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockWriteOff" ADD CONSTRAINT "StockWriteOff_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

