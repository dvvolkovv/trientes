-- Слайс FK: личная нитка с преподавателем (решение D2).
-- Пометка «по занятию» в нитке «человек ↔ человек» — тот же приём, что у нитки с
-- магазином в FI. Аддитивно и без бэкфилла: прежним сообщениям занятие задним числом не
-- приписываем (прецеденты AR, DR, DV, EI).
ALTER TABLE "SpecialistMessage" ADD COLUMN "classSlotId" TEXT;

CREATE INDEX "SpecialistMessage_classSlotId_idx" ON "SpecialistMessage"("classSlotId");

-- Связь рвётся, а не каскадит: снятое занятие не должно уносить разговор о нём — в нём
-- остаются слова обеих сторон (правило BP о неизменяемости сказанного).
ALTER TABLE "SpecialistMessage"
  ADD CONSTRAINT "SpecialistMessage_classSlotId_fkey"
  FOREIGN KEY ("classSlotId") REFERENCES "ClassSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
