-- Слайс DR: налог в предложении и чеке (ТЗ § 17).
-- Миграция аддитивная, без бэкфилла: прежним чекам налог не приписываем — его не
-- считали, и записать его задним числом значило бы придумать факт.

CREATE TYPE "TaxRegime" AS ENUM ('UNSPECIFIED', 'VAT', 'NOT_VAT');

ALTER TABLE "Company" ADD COLUMN "taxRegime" "TaxRegime" NOT NULL DEFAULT 'UNSPECIFIED';

ALTER TABLE "ProductOffer" ADD COLUMN "taxPercent" DECIMAL(4,1);

ALTER TABLE "Sale" ADD COLUMN "taxTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
                  ADD COLUMN "taxRegime" "TaxRegime" NOT NULL DEFAULT 'UNSPECIFIED',
                  ADD COLUMN "taxNumber" TEXT;

ALTER TABLE "SaleLine" ADD COLUMN "taxPercent" DECIMAL(4,1),
                      ADD COLUMN "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;
