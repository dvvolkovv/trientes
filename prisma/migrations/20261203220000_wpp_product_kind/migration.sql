-- Тип позиции мирового паспорта (ТЗ WPP, раздел 4), слайс DG.
-- Аддитивно: у всех существующих паспортов тип «товар» — они описывают вещь в штуках.
CREATE TYPE "ProductKind" AS ENUM ('GOODS', 'DIGITAL', 'SERVICE', 'CLASS', 'BOOKING', 'PASS');

ALTER TABLE "Product" ADD COLUMN "kind" "ProductKind" NOT NULL DEFAULT 'GOODS';
