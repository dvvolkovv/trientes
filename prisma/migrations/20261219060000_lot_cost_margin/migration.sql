-- Себестоимость партии и её снимок в строке чека (слайс HI).
-- Аддитивная миграция без бэкфилла: себестоимости прежних партий мы не знаем, и вывести
-- её из цены заказа поставщику задним числом значило бы придумать факт (прецеденты AR,
-- DR, DV, EI). У прежних чеков снимка нет — маржа по ним честно не считается.
ALTER TABLE "ProductLot" ADD COLUMN "unitCost" DECIMAL(18,4);
ALTER TABLE "ProductLot" ADD COLUMN "costCurrency" TEXT;

ALTER TABLE "SaleLine" ADD COLUMN "unitCost" DECIMAL(18,4);
ALTER TABLE "SaleLine" ADD COLUMN "costCurrency" TEXT;
