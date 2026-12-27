-- Слайс JD: оплата абонемента по ссылке рождает чек (и абонемент) — один на заказ.
ALTER TABLE "ShopOrder" ADD COLUMN "saleId" TEXT;
CREATE UNIQUE INDEX "ShopOrder_saleId_key" ON "ShopOrder"("saleId");
