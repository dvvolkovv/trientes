-- Слайс FU: заказ оплаты позиции счётом службы оплаты.
-- Аддитивно: прежних заказов не было вовсе, бэкфиллу нечего приписывать.
CREATE TYPE "ShopOrderStatus" AS ENUM ('AWAITING_INVOICE', 'AWAITING_PAYMENT', 'PROCESSING', 'PAID', 'UNDERPAID', 'EXPIRED', 'REFUNDED');

CREATE TABLE "ShopOrder" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "offerId" TEXT,
    "linkId" TEXT NOT NULL,
    "amount" DECIMAL(30,8) NOT NULL,
    "unit" TEXT NOT NULL,
    "currency" TEXT,
    "coinSymbol" TEXT,
    "invoice" TEXT,
    "payUrl" TEXT,
    "expiresAt" TIMESTAMP(3),
    "version" INTEGER,
    "status" "ShopOrderStatus" NOT NULL DEFAULT 'AWAITING_INVOICE',
    "serviceStatus" TEXT,
    "ownerKey" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "ipHash" TEXT,
    "checkedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopOrder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShopOrder_number_key" ON "ShopOrder"("number");
-- Один счёт — не больше одного заказа: гонку двух привязок проигрывает индекс.
CREATE UNIQUE INDEX "ShopOrder_invoice_key" ON "ShopOrder"("invoice");
CREATE INDEX "ShopOrder_companyId_createdAt_idx" ON "ShopOrder"("companyId", "createdAt");
CREATE INDEX "ShopOrder_ownerKey_createdAt_idx" ON "ShopOrder"("ownerKey", "createdAt");
CREATE INDEX "ShopOrder_status_checkedAt_idx" ON "ShopOrder"("status", "checkedAt");

ALTER TABLE "ShopOrder" ADD CONSTRAINT "ShopOrder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShopOrder" ADD CONSTRAINT "ShopOrder_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShopOrder" ADD CONSTRAINT "ShopOrder_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
