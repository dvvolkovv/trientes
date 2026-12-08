-- Слайс EW (ТЗ WPP 15.5 п. 4): паспорт как канал закупки.
-- Аддитивно и без бэкфилла: прежним заказам предложений производителя не приписываем —
-- их не было, и запись задним числом была бы придуманным фактом (прецеденты AR, DR, DV).

CREATE TYPE "SupplySide" AS ENUM ('BUYER', 'SUPPLIER');

ALTER TABLE "SupplyOrder" ADD COLUMN "changesProposedAt" TIMESTAMP(3);

ALTER TABLE "SupplyOrderLine" ADD COLUMN "supplierQty" DECIMAL(18,3);
ALTER TABLE "SupplyOrderLine" ADD COLUMN "supplierNote" TEXT;

ALTER TABLE "ReorderRule" ADD COLUMN "toProducer" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ReorderRule" ALTER COLUMN "supplierId" DROP NOT NULL;

CREATE TABLE "SupplyOrderMessage" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "side" "SupplySide" NOT NULL,
    "authorId" TEXT,
    "body" TEXT NOT NULL,
    "readByBuyerAt" TIMESTAMP(3),
    "readBySupplierAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplyOrderMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupplyOrderMessage_orderId_createdAt_idx" ON "SupplyOrderMessage"("orderId", "createdAt");

ALTER TABLE "SupplyOrderMessage" ADD CONSTRAINT "SupplyOrderMessage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "SupplyOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplyOrderMessage" ADD CONSTRAINT "SupplyOrderMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
