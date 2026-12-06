-- CreateEnum
CREATE TYPE "RecallMode" AS ENUM ('WITHDRAW', 'BLOCK');

-- CreateEnum
CREATE TYPE "RecallScope" AS ENUM ('ALL', 'BATCHES');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "discontinuedAt" TIMESTAMP(3),
ADD COLUMN     "discontinuedNote" TEXT,
ADD COLUMN     "recallActiveAt" TIMESTAMP(3),
ADD COLUMN     "replacedByProductId" TEXT;

-- AlterTable
ALTER TABLE "ProductOffer" ADD COLUMN     "recallHoldAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ProductRecall" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "companyId" TEXT,
    "userId" TEXT,
    "mode" "RecallMode" NOT NULL,
    "scope" "RecallScope" NOT NULL,
    "batches" TEXT,
    "reason" TEXT NOT NULL,
    "instruction" TEXT NOT NULL,
    "noticedBuyers" INTEGER NOT NULL DEFAULT 0,
    "liftedAt" TIMESTAMP(3),
    "liftedById" TEXT,
    "liftReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductRecall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductRecallCheck" (
    "id" TEXT NOT NULL,
    "recallId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductRecallCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductRecall_productId_createdAt_idx" ON "ProductRecall"("productId", "createdAt");

-- CreateIndex
CREATE INDEX "ProductRecall_liftedAt_idx" ON "ProductRecall"("liftedAt");

-- CreateIndex
CREATE INDEX "ProductRecallCheck_companyId_createdAt_idx" ON "ProductRecallCheck"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductRecallCheck_recallId_companyId_key" ON "ProductRecallCheck"("recallId", "companyId");

-- CreateIndex
CREATE INDEX "Product_recallActiveAt_idx" ON "Product"("recallActiveAt");

-- CreateIndex
CREATE INDEX "ProductOffer_recallHoldAt_idx" ON "ProductOffer"("recallHoldAt");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_replacedByProductId_fkey" FOREIGN KEY ("replacedByProductId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecall" ADD CONSTRAINT "ProductRecall_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecall" ADD CONSTRAINT "ProductRecall_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecall" ADD CONSTRAINT "ProductRecall_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecallCheck" ADD CONSTRAINT "ProductRecallCheck_recallId_fkey" FOREIGN KEY ("recallId") REFERENCES "ProductRecall"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecallCheck" ADD CONSTRAINT "ProductRecallCheck_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRecallCheck" ADD CONSTRAINT "ProductRecallCheck_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

