-- CreateEnum
CREATE TYPE "SelfEmployedDocKind" AS ENUM ('INVOICE', 'RECEIPT');

-- CreateTable
CREATE TABLE "SelfEmployedAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "countryCode" TEXT,
    "taxNumber" TEXT,
    "taxRegime" "TaxRegime" NOT NULL DEFAULT 'UNSPECIFIED',
    "taxPercent" DECIMAL(5,2),
    "currency" TEXT NOT NULL,
    "requisites" TEXT,
    "payoutCoin" TEXT,
    "payoutAddress" TEXT,
    "invoiceSeq" INTEGER NOT NULL DEFAULT 0,
    "receiptSeq" INTEGER NOT NULL DEFAULT 0,
    "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SelfEmployedAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfEmployedDoc" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" "SelfEmployedDocKind" NOT NULL,
    "number" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "taxPercent" DECIMAL(5,2),
    "taxTotal" DECIMAL(14,2),
    "note" TEXT,
    "payMethod" TEXT,
    "payCoin" TEXT,
    "payAmount" DECIMAL(30,8),
    "payRate" DECIMAL(20,8),
    "payTxHash" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,

    CONSTRAINT "SelfEmployedDoc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfEmployedExpense" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "orderId" TEXT,
    "day" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "note" TEXT,
    "photoName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfEmployedExpense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SelfEmployedAccount_userId_key" ON "SelfEmployedAccount"("userId");

-- CreateIndex
CREATE INDEX "SelfEmployedDoc_accountId_issuedAt_idx" ON "SelfEmployedDoc"("accountId", "issuedAt");

-- CreateIndex
CREATE INDEX "SelfEmployedDoc_orderId_issuedAt_idx" ON "SelfEmployedDoc"("orderId", "issuedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SelfEmployedDoc_accountId_kind_number_key" ON "SelfEmployedDoc"("accountId", "kind", "number");

-- CreateIndex
CREATE INDEX "SelfEmployedExpense_accountId_day_idx" ON "SelfEmployedExpense"("accountId", "day");

-- CreateIndex
CREATE INDEX "SelfEmployedExpense_orderId_idx" ON "SelfEmployedExpense"("orderId");

-- AddForeignKey
ALTER TABLE "SelfEmployedAccount" ADD CONSTRAINT "SelfEmployedAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfEmployedDoc" ADD CONSTRAINT "SelfEmployedDoc_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "SelfEmployedAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfEmployedDoc" ADD CONSTRAINT "SelfEmployedDoc_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ServiceOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfEmployedExpense" ADD CONSTRAINT "SelfEmployedExpense_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "SelfEmployedAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfEmployedExpense" ADD CONSTRAINT "SelfEmployedExpense_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ServiceOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

