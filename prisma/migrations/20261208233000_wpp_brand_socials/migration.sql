-- Ссылки бренда в паспорте (ТЗ WPP 23.2, слайс ET).
-- Аддитивно и без бэкфилла: ссылок у паспортов не было, а выводить их из текста описания
-- значило бы придумать факт (прецеденты AR, DR, DV, EI).
ALTER TABLE "Product" ADD COLUMN "brandWebsite" TEXT;
ALTER TABLE "Product" ADD COLUMN "socials" JSONB;
