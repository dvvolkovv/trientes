-- CreateEnum
CREATE TYPE "ChainCheckStatus" AS ENUM ('MATCH', 'DIFF', 'ERROR');

-- CreateTable
CREATE TABLE "ChainCheck" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "moneyAccountId" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "ChainCheckStatus" NOT NULL,
    "reason" TEXT,
    "network" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "chainAmount" DECIMAL(38,18),
    "bookAmount" DECIMAL(38,18) NOT NULL,
    "diff" DECIMAL(38,18),
    "height" TEXT,
    "manual" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ChainCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChainCheck_moneyAccountId_checkedAt_idx" ON "ChainCheck"("moneyAccountId", "checkedAt");

-- CreateIndex
CREATE INDEX "ChainCheck_tenantId_checkedAt_idx" ON "ChainCheck"("tenantId", "checkedAt");

-- AddForeignKey
ALTER TABLE "ChainCheck" ADD CONSTRAINT "ChainCheck_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChainCheck" ADD CONSTRAINT "ChainCheck_moneyAccountId_fkey" FOREIGN KEY ("moneyAccountId") REFERENCES "MoneyAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

