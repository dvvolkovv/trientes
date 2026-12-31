-- CreateEnum
CREATE TYPE "BankFormat" AS ENUM ('CAMT053', 'MT940');

-- CreateEnum
CREATE TYPE "BankLineStatus" AS ENUM ('OPEN', 'MATCHED', 'POSTED', 'IGNORED');

-- CreateTable
CREATE TABLE "BankStatement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "moneyAccountId" TEXT NOT NULL,
    "format" "BankFormat" NOT NULL,
    "fileHash" TEXT NOT NULL,
    "ref" TEXT,
    "iban" TEXT,
    "unit" TEXT NOT NULL,
    "fromDate" DATE,
    "toDate" DATE,
    "openingBalance" DECIMAL(38,8),
    "openingDate" DATE,
    "closingBalance" DECIMAL(38,8),
    "closingDate" DATE,
    "lineCount" INTEGER NOT NULL,
    "duplicateCount" INTEGER NOT NULL DEFAULT 0,
    "importedBy" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankStatement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "moneyAccountId" TEXT NOT NULL,
    "n" INTEGER NOT NULL,
    "bookingDate" DATE NOT NULL,
    "valueDate" DATE,
    "amount" DECIMAL(38,8) NOT NULL,
    "unit" TEXT NOT NULL,
    "counterName" TEXT,
    "counterIban" TEXT,
    "remittance" TEXT,
    "endToEnd" TEXT,
    "bankRef" TEXT,
    "dedupKey" TEXT NOT NULL,
    "status" "BankLineStatus" NOT NULL DEFAULT 'OPEN',
    "tries" INTEGER NOT NULL DEFAULT 0,
    "invoiceId" TEXT,
    "invoicePaymentId" TEXT,
    "entryId" TEXT,
    "account" TEXT,
    "ignoreReason" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "BankLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BankStatement_tenantId_moneyAccountId_idx" ON "BankStatement"("tenantId", "moneyAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "BankStatement_moneyAccountId_fileHash_key" ON "BankStatement"("moneyAccountId", "fileHash");

-- CreateIndex
CREATE INDEX "BankLine_tenantId_status_idx" ON "BankLine"("tenantId", "status");

-- CreateIndex
CREATE INDEX "BankLine_statementId_idx" ON "BankLine"("statementId");

-- CreateIndex
CREATE UNIQUE INDEX "BankLine_moneyAccountId_dedupKey_key" ON "BankLine"("moneyAccountId", "dedupKey");

-- AddForeignKey
ALTER TABLE "BankStatement" ADD CONSTRAINT "BankStatement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankStatement" ADD CONSTRAINT "BankStatement_moneyAccountId_fkey" FOREIGN KEY ("moneyAccountId") REFERENCES "MoneyAccount"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankLine" ADD CONSTRAINT "BankLine_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "BankStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankLine" ADD CONSTRAINT "BankLine_moneyAccountId_fkey" FOREIGN KEY ("moneyAccountId") REFERENCES "MoneyAccount"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

