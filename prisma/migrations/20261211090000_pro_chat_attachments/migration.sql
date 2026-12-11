-- Слайс FP: чат заказа как мессенджер — вложения, голосовые, точка на карте
-- (ТЗ специалиста, раздел «Чаты»).
--
-- Аддитивно и без бэкфилла: у прежних сообщений вложений не было, и выводить их
-- из текста значило бы придумать факт (прецеденты AR, DR, DV, EI).

-- 1. Вложения сообщения: фото, документ, голосовое. Лежат приватно и отдаются
-- маршрутом с проверкой стороны нитки.
ALTER TABLE "SpecialistMessage" ADD COLUMN "attachments" JSONB;

-- 2. Точка на карте: поля, а не вложение — это не файл.
ALTER TABLE "SpecialistMessage" ADD COLUMN "geoLat" DOUBLE PRECISION;
ALTER TABLE "SpecialistMessage" ADD COLUMN "geoLon" DOUBLE PRECISION;
ALTER TABLE "SpecialistMessage" ADD COLUMN "geoLabel" TEXT;
