-- Слайс EH (ТЗ WPP 12.4): запрещённые и ограниченные группы товаров.
-- Аддитивно и без бэкфилла: прежним паспортам групп не приписываем — это был бы
-- придуманный факт (прецеденты AR, DR, DV).
--
-- Колонка **nullable и без default**, как все прочие скалярные списки проекта
-- (`rubricStyleIds`, `exportBannedCountries`): Prisma 5 пишет в такую колонку NULL и
-- читает его как пустой массив, а `NOT NULL` без default ронял бы `product.create()`
-- (`P2011`) — поймано живым посевом прогона.
ALTER TABLE "Product" ADD COLUMN "restrictions" TEXT[];

ALTER TABLE "ProductOffer" ADD COLUMN "licenseHoldAt" TIMESTAMP(3);
ALTER TABLE "ProductOffer" ADD COLUMN "licenseHoldReason" TEXT;
