-- Слайс FI: пометка «по занятию» у сообщения покупателя (решение D1).
-- Аддитивно и без бэкфилла: прежним сообщениям занятие задним числом не приписываем —
-- это был бы придуманный факт (прецеденты AR, DR, DV, EI).
ALTER TABLE "CustomerMessage" ADD COLUMN "classSlotId" TEXT;

ALTER TABLE "CustomerMessage"
  ADD CONSTRAINT "CustomerMessage_classSlotId_fkey"
  FOREIGN KEY ("classSlotId") REFERENCES "ClassSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "CustomerMessage_classSlotId_idx" ON "CustomerMessage"("classSlotId");
