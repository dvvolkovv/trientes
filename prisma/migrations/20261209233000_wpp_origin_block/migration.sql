-- Слайс FE: блок «Происхождение» — сырьё и цепочка поставки (ТЗ WPP, раздел 5).
-- Аддитивно и без бэкфилла: происхождения у паспортов не было, и вывести его из
-- описания значило бы придумать факт (прецеденты AR, DR, DV, EI).
ALTER TABLE "Product" ADD COLUMN "materials" JSONB;
ALTER TABLE "Product" ADD COLUMN "supplyChain" JSONB;
