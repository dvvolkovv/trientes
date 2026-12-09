-- Адресный отзыв партии (слайс EZ, ТЗ WPP 12.3). Аддитивно, без бэкфилла: живых отзывов и
-- партий в базе ноль, а приписать прежним записям коды задним числом значило бы придумать
-- факт (прецеденты AR, DR, DV, EI, EY).

ALTER TABLE "ProductRecall" ADD COLUMN "batchCodes" TEXT[];

ALTER TABLE "ProductLot" ADD COLUMN "recallId" TEXT;
CREATE INDEX "ProductLot_recallId_idx" ON "ProductLot"("recallId");
ALTER TABLE "ProductLot" ADD CONSTRAINT "ProductLot_recallId_fkey"
  FOREIGN KEY ("recallId") REFERENCES "ProductRecall"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "StockBalance" ADD COLUMN "recalledAt" TIMESTAMP(3);
CREATE INDEX "StockBalance_productId_recalledAt_idx" ON "StockBalance"("productId", "recalledAt");
