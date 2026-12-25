-- CreateEnum
CREATE TYPE "GiftCertificateStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- AlterEnum
ALTER TYPE "SalePayment" ADD VALUE 'CERTIFICATE';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "certSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "GiftCertificate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "balance" DECIMAL(18,2) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "codeHash" TEXT NOT NULL,
    "codePrefix" TEXT NOT NULL,
    "issuedToName" TEXT,
    "issuedToEmail" TEXT,
    "holderUserId" TEXT,
    "heldAt" TIMESTAMP(3),
    "payment" "SalePayment" NOT NULL,
    "payNote" TEXT,
    "status" "GiftCertificateStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "cancelledBalance" DECIMAL(18,2),
    "cancelledById" TEXT,
    "issuedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GiftCertificate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GiftCertificateRedemption" (
    "id" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GiftCertificateRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GiftCertificate_codeHash_key" ON "GiftCertificate"("codeHash");

-- CreateIndex
CREATE INDEX "GiftCertificate_companyId_createdAt_idx" ON "GiftCertificate"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "GiftCertificate_holderUserId_idx" ON "GiftCertificate"("holderUserId");

-- CreateIndex
CREATE UNIQUE INDEX "GiftCertificate_companyId_number_key" ON "GiftCertificate"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "GiftCertificateRedemption_saleId_key" ON "GiftCertificateRedemption"("saleId");

-- CreateIndex
CREATE INDEX "GiftCertificateRedemption_certificateId_createdAt_idx" ON "GiftCertificateRedemption"("certificateId", "createdAt");

-- AddForeignKey
ALTER TABLE "GiftCertificate" ADD CONSTRAINT "GiftCertificate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftCertificate" ADD CONSTRAINT "GiftCertificate_holderUserId_fkey" FOREIGN KEY ("holderUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftCertificate" ADD CONSTRAINT "GiftCertificate_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftCertificateRedemption" ADD CONSTRAINT "GiftCertificateRedemption_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "GiftCertificate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftCertificateRedemption" ADD CONSTRAINT "GiftCertificateRedemption_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

