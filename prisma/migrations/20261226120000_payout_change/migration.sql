-- CreateEnum
CREATE TYPE "PayoutChangeTarget" AS ENUM ('PERSONAL', 'COMPANY');

-- CreateEnum
CREATE TYPE "PayoutChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "CaseSubjectType" ADD VALUE 'PAYOUT_CHANGE';

-- CreateTable
CREATE TABLE "PayoutChange" (
    "id" TEXT NOT NULL,
    "target" "PayoutChangeTarget" NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT,
    "fromLinkId" TEXT NOT NULL,
    "fromMerchantId" TEXT NOT NULL,
    "fromMerchantName" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "merchantName" TEXT NOT NULL,
    "info" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "PayoutChangeStatus" NOT NULL DEFAULT 'PENDING',
    "cooldownUntil" TIMESTAMP(3) NOT NULL,
    "risk" TEXT NOT NULL,
    "riskFacts" JSONB,
    "ip" TEXT,
    "userAgent" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayoutChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PayoutChange_userId_status_idx" ON "PayoutChange"("userId", "status");

-- CreateIndex
CREATE INDEX "PayoutChange_companyId_status_idx" ON "PayoutChange"("companyId", "status");

-- AddForeignKey
ALTER TABLE "PayoutChange" ADD CONSTRAINT "PayoutChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayoutChange" ADD CONSTRAINT "PayoutChange_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
