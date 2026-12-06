-- Слайс DZ — онлайн live: ссылка на трансляцию, правило раскрытия, напоминание.
-- Аддитивная миграция: ни одной строки не переписывает.

-- Поля трансляции у предложения продавца (комната, платформа, окно раскрытия).
ALTER TABLE "ProductOffer" ADD COLUMN "livePlatform" TEXT;
ALTER TABLE "ProductOffer" ADD COLUMN "livePlatformCustom" TEXT;
ALTER TABLE "ProductOffer" ADD COLUMN "liveUrl" TEXT;
ALTER TABLE "ProductOffer" ADD COLUMN "liveOpensMin" INTEGER;

-- Ссылка конкретного занятия (сильнее комнаты предложения).
ALTER TABLE "ClassSlot" ADD COLUMN "liveUrl" TEXT;

-- Ёмкость онлайн-занятия может быть не задана: NULL = без ограничения мест.
-- Живые строки несут числа, поэтому снятие NOT NULL ничего не меняет.
ALTER TABLE "ClassSlot" ALTER COLUMN "capacity" DROP NOT NULL;

-- Штамп отправленного напоминания — на записи, а не на слоте.
ALTER TABLE "ClassBooking" ADD COLUMN "remindedAt" TIMESTAMP(3);
CREATE INDEX "ClassBooking_status_remindedAt_idx" ON "ClassBooking"("status", "remindedAt");
