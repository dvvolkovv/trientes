-- CreateEnum
CREATE TYPE "ServiceOrderStatus" AS ENUM ('REQUESTED', 'DECLINED', 'CANCELLED', 'ACCEPTED', 'QUOTED', 'IN_PROGRESS', 'ACT_PENDING', 'DONE', 'DISPUTED');

-- AlterTable
ALTER TABLE "SpecialistMessage" ADD COLUMN     "orderEvent" TEXT,
ADD COLUMN     "orderId" TEXT;

-- AlterTable
ALTER TABLE "SpecialistProfile" ADD COLUMN     "orderSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ServiceOrder" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "specialistUserId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "companyId" TEXT,
    "companyName" TEXT,
    "status" "ServiceOrderStatus" NOT NULL DEFAULT 'REQUESTED',
    "title" TEXT NOT NULL,
    "details" TEXT,
    "address" TEXT,
    "preferredAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" "SpecialistSide",
    "cancelReason" TEXT,
    "surveyAt" TIMESTAMP(3),
    "surveyNotes" TEXT,
    "surveyMedia" JSONB,
    "actIssuedAt" TIMESTAMP(3),
    "actNotes" TEXT,
    "actMedia" JSONB,
    "actSignedAt" TIMESTAMP(3),
    "score" INTEGER,
    "reviewText" TEXT,
    "reviewMedia" JSONB,
    "ratedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceOrderQuote" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "note" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,

    CONSTRAINT "ServiceOrderQuote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ServiceOrder_customerUserId_createdAt_idx" ON "ServiceOrder"("customerUserId", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceOrder_specialistUserId_status_idx" ON "ServiceOrder"("specialistUserId", "status");

-- CreateIndex
CREATE INDEX "ServiceOrder_threadId_createdAt_idx" ON "ServiceOrder"("threadId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceOrder_specialistUserId_number_key" ON "ServiceOrder"("specialistUserId", "number");

-- CreateIndex
CREATE INDEX "ServiceOrderQuote_orderId_issuedAt_idx" ON "ServiceOrderQuote"("orderId", "issuedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceOrderQuote_orderId_version_key" ON "ServiceOrderQuote"("orderId", "version");

-- CreateIndex
CREATE INDEX "SpecialistMessage_orderId_createdAt_idx" ON "SpecialistMessage"("orderId", "createdAt");

-- AddForeignKey
ALTER TABLE "SpecialistMessage" ADD CONSTRAINT "SpecialistMessage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ServiceOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceOrder" ADD CONSTRAINT "ServiceOrder_specialistUserId_fkey" FOREIGN KEY ("specialistUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceOrder" ADD CONSTRAINT "ServiceOrder_customerUserId_fkey" FOREIGN KEY ("customerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceOrder" ADD CONSTRAINT "ServiceOrder_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "SpecialistThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceOrder" ADD CONSTRAINT "ServiceOrder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceOrderQuote" ADD CONSTRAINT "ServiceOrderQuote_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ServiceOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

