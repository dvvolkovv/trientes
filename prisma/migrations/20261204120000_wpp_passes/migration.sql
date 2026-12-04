-- CreateEnum
CREATE TYPE "PassStatus" AS ENUM ('ISSUED', 'ACTIVE', 'CANCELLED');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "passSeq" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ProductOffer" ADD COLUMN     "passAppliesToProductId" TEXT,
ADD COLUMN     "passValidDays" INTEGER,
ADD COLUMN     "passVisits" INTEGER;

-- CreateTable
CREATE TABLE "Pass" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "offerId" TEXT,
    "totalVisits" INTEGER,
    "usedVisits" INTEGER NOT NULL DEFAULT 0,
    "validDays" INTEGER,
    "appliesToProductId" TEXT,
    "activationHash" TEXT NOT NULL,
    "activationPrefix" TEXT NOT NULL,
    "activationExpiresAt" TIMESTAMP(3) NOT NULL,
    "issuedToName" TEXT,
    "issuedToEmail" TEXT,
    "holderUserId" TEXT,
    "activatedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "tokenHash" TEXT NOT NULL,
    "status" "PassStatus" NOT NULL DEFAULT 'ISSUED',
    "cancelReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "saleId" TEXT,
    "issuedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PassVisit" (
    "id" TEXT NOT NULL,
    "passId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "slotId" TEXT,
    "bookingId" TEXT,
    "markedById" TEXT,
    "note" TEXT,
    "revertedAt" TIMESTAMP(3),
    "revertReason" TEXT,

    CONSTRAINT "PassVisit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Pass_activationHash_key" ON "Pass"("activationHash");

-- CreateIndex
CREATE UNIQUE INDEX "Pass_tokenHash_key" ON "Pass"("tokenHash");

-- CreateIndex
CREATE INDEX "Pass_companyId_createdAt_idx" ON "Pass"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "Pass_holderUserId_createdAt_idx" ON "Pass"("holderUserId", "createdAt");

-- CreateIndex
CREATE INDEX "Pass_productId_createdAt_idx" ON "Pass"("productId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Pass_companyId_number_key" ON "Pass"("companyId", "number");

-- CreateIndex
CREATE INDEX "PassVisit_passId_at_idx" ON "PassVisit"("passId", "at");

-- CreateIndex
CREATE INDEX "PassVisit_slotId_idx" ON "PassVisit"("slotId");

-- AddForeignKey
ALTER TABLE "ProductOffer" ADD CONSTRAINT "ProductOffer_passAppliesToProductId_fkey" FOREIGN KEY ("passAppliesToProductId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "ProductOffer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_appliesToProductId_fkey" FOREIGN KEY ("appliesToProductId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_holderUserId_fkey" FOREIGN KEY ("holderUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassVisit" ADD CONSTRAINT "PassVisit_passId_fkey" FOREIGN KEY ("passId") REFERENCES "Pass"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassVisit" ADD CONSTRAINT "PassVisit_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "ClassSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassVisit" ADD CONSTRAINT "PassVisit_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "ClassBooking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassVisit" ADD CONSTRAINT "PassVisit_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

