-- Ссылка строки чека на акцию, по которой продано (ТЗ WPP 25.3), слайс EU. Аддитивно и
-- без бэкфилла: прежние продажи шли без акций, и приписать им уценку задним числом
-- значило бы придумать факт.
ALTER TABLE "SaleLine" ADD COLUMN "offerPromoId" TEXT;
CREATE INDEX "SaleLine_offerPromoId_idx" ON "SaleLine"("offerPromoId");
ALTER TABLE "SaleLine" ADD CONSTRAINT "SaleLine_offerPromoId_fkey" FOREIGN KEY ("offerPromoId") REFERENCES "OfferPromo"("id") ON DELETE SET NULL ON UPDATE CASCADE;
