-- Слайс EX: видимость остатка (ТЗ WPP раздел 7, строка «Видимость»).
-- Аддитивно и без бэкфилла: умолчание BANDS — это ровно то, что прод показывает с BC,
-- а порога «мало» у живых предложений нет, и приписать им своё число задним числом
-- значило бы придумать факт (прецеденты AR, DR, DV, EI).
CREATE TYPE "StockVisibility" AS ENUM ('BANDS', 'EXACT', 'HIDDEN');

ALTER TABLE "ProductOffer"
  ADD COLUMN "stockVisibility" "StockVisibility" NOT NULL DEFAULT 'BANDS',
  ADD COLUMN "stockLowQty" DECIMAL(18,3);
