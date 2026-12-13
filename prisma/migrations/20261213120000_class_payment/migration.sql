-- Оплата записи на занятие (слайс FZ). Аддитивно: прежним записям способ оплаты задним
-- числом не приписываем — его не называли, и запись об этом была бы придуманным фактом
-- (прецеденты AR, DR, DV, EI).
CREATE TYPE "ClassPayMethod" AS ENUM ('CASH', 'ONLINE', 'PASS');

ALTER TABLE "ClassBooking"
  ADD COLUMN "payMethod"   "ClassPayMethod",
  ADD COLUMN "payAmount"   DECIMAL(18,2),
  ADD COLUMN "payCurrency" TEXT,
  ADD COLUMN "paidAt"      TIMESTAMP(3),
  ADD COLUMN "paidById"    TEXT,
  ADD COLUMN "saleId"      TEXT;

ALTER TABLE "ClassBooking"
  ADD CONSTRAINT "ClassBooking_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ClassBooking_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ShopOrder" ADD COLUMN "classBookingId" TEXT;

CREATE UNIQUE INDEX "ShopOrder_classBookingId_key" ON "ShopOrder"("classBookingId");

ALTER TABLE "ShopOrder"
  ADD CONSTRAINT "ShopOrder_classBookingId_fkey" FOREIGN KEY ("classBookingId") REFERENCES "ClassBooking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
