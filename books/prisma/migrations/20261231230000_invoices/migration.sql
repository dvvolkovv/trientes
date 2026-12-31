-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('SALE', 'PURCHASE');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "purchaseInvoiceSeq" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "saleInvoiceSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "InvoiceKind" NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "number" INTEGER,
    "supplierRef" TEXT,
    "counterpartyId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "unit" TEXT NOT NULL,
    "pricesIncludeTax" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "externalId" TEXT,
    "net" DECIMAL(38,18),
    "tax" DECIMAL(38,18),
    "gross" DECIMAL(38,18),
    "grossBase" DECIMAL(38,4),
    "rate" DECIMAL(38,18),
    "entryId" TEXT,
    "issuedAt" TIMESTAMP(3),
    "issuedBy" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "cancelEntryId" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "n" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "qty" DECIMAL(38,6) NOT NULL,
    "price" DECIMAL(38,18) NOT NULL,
    "taxPercent" DECIMAL(5,2) NOT NULL,
    "account" TEXT NOT NULL,
    "itemId" TEXT,

    CONSTRAINT "InvoiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoicePayment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "moneyAccountId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(38,18) NOT NULL,
    "baseCleared" DECIMAL(38,4) NOT NULL,
    "entryId" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "reverseEntryId" TEXT,
    "byName" TEXT NOT NULL,
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoicePayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Invoice_tenantId_kind_status_idx" ON "Invoice"("tenantId", "kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_tenantId_kind_number_key" ON "Invoice"("tenantId", "kind", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_tenantId_externalId_key" ON "Invoice"("tenantId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_tenantId_counterpartyId_supplierRef_key" ON "Invoice"("tenantId", "counterpartyId", "supplierRef");

-- CreateIndex
CREATE INDEX "InvoiceLine_invoiceId_idx" ON "InvoiceLine"("invoiceId");

-- CreateIndex
CREATE INDEX "InvoicePayment_invoiceId_idx" ON "InvoicePayment"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePayment_invoiceId_externalId_key" ON "InvoicePayment"("invoiceId", "externalId");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePayment" ADD CONSTRAINT "InvoicePayment_moneyAccountId_fkey" FOREIGN KEY ("moneyAccountId") REFERENCES "MoneyAccount"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

