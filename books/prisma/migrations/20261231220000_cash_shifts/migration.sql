-- CreateEnum
CREATE TYPE "ShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CashMoveKind" AS ENUM ('CASH_IN', 'CASH_OUT');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "shiftSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CashShift" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "moneyAccountId" TEXT NOT NULL,
    "status" "ShiftStatus" NOT NULL DEFAULT 'OPEN',
    "openKey" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedBy" TEXT NOT NULL,
    "openedByName" TEXT NOT NULL,
    "openingCount" DECIMAL(38,18) NOT NULL,
    "openingBook" DECIMAL(38,18) NOT NULL,
    "openEntryId" TEXT,
    "cashSales" DECIMAL(38,18),
    "salesEntryId" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,
    "closedByName" TEXT,
    "closingBook" DECIMAL(38,18),
    "countedCash" DECIMAL(38,18),
    "difference" DECIMAL(38,18),
    "diffEntryId" TEXT,
    "note" TEXT,

    CONSTRAINT "CashShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashMove" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "kind" "CashMoveKind" NOT NULL,
    "amount" DECIMAL(38,18) NOT NULL,
    "counter" TEXT NOT NULL,
    "memo" TEXT,
    "entryId" TEXT NOT NULL,
    "byName" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashMove_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashShift_openKey_key" ON "CashShift"("openKey");

-- CreateIndex
CREATE INDEX "CashShift_moneyAccountId_openedAt_idx" ON "CashShift"("moneyAccountId", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CashShift_tenantId_number_key" ON "CashShift"("tenantId", "number");

-- CreateIndex
CREATE INDEX "CashMove_shiftId_idx" ON "CashMove"("shiftId");

-- AddForeignKey
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_moneyAccountId_fkey" FOREIGN KEY ("moneyAccountId") REFERENCES "MoneyAccount"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMove" ADD CONSTRAINT "CashMove_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "CashShift"("id") ON DELETE CASCADE ON UPDATE CASCADE;

