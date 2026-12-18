-- Обращения в поддержку (слайс GY).
-- Аддитивно: ни одной строки не переписывает, у живых записей ничего не меняется.

-- CreateEnum
CREATE TYPE "SupportTopic" AS ENUM ('PAYMENT', 'CASHBACK', 'ORDER', 'ACCOUNT', 'KYB', 'OTHER');

-- AlterEnum
ALTER TYPE "CaseSubjectType" ADD VALUE 'SUPPORT';

-- CreateTable
CREATE TABLE "SupportTicket" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "topic" "SupportTopic" NOT NULL,
    "body" TEXT NOT NULL,
    "companyId" TEXT,
    "locale" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupportTicket_userId_createdAt_idx" ON "SupportTicket"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportTicket_createdAt_idx" ON "SupportTicket"("createdAt");

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
