-- Заявленный оператором обмена суточный объём торгов монеты (слайс FQ).
-- Аддитивно и без бэкфилла: заявлений до слайса не было, и выводить их из
-- нашего чтения значило бы придумать факт.
ALTER TABLE "CoinCard" ADD COLUMN "declaredVolumeCoin" DECIMAL(30,8);
ALTER TABLE "CoinCard" ADD COLUMN "declaredVolumeAt" TIMESTAMP(3);
