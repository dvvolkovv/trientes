-- DropIndex
DROP INDEX "Invoice_tenantId_kind_number_key";

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "creditOfId" TEXT,
ADD COLUMN     "isCredit" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "creditNoteSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "InvoiceReminder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "invoiceIds" TEXT[],
    "unit" TEXT NOT NULL,
    "total" DECIMAL(38,18) NOT NULL,
    "locale" TEXT NOT NULL,
    "sentBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InvoiceReminder_tenantId_counterpartyId_idx" ON "InvoiceReminder"("tenantId", "counterpartyId");

-- CreateIndex
CREATE INDEX "Invoice_creditOfId_idx" ON "Invoice"("creditOfId");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_tenantId_kind_isCredit_number_key" ON "Invoice"("tenantId", "kind", "isCredit", "number");

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_creditOfId_fkey" FOREIGN KEY ("creditOfId") REFERENCES "Invoice"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_counterpartyId_fkey" FOREIGN KEY ("counterpartyId") REFERENCES "Counterparty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

