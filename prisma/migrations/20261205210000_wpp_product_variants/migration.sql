-- Варианты товара (ТЗ WPP 12.1, слайс DT). Аддитивная миграция без бэкфилла: у всех
-- прежних паспортов `parentId` пуст, то есть каждый остаётся самостоятельной моделью.
ALTER TABLE "Product" ADD COLUMN "parentId" TEXT;
ALTER TABLE "Product" ADD COLUMN "variantValues" JSONB;

CREATE INDEX "Product_parentId_idx" ON "Product"("parentId");

-- SET NULL, а не каскад: вариант переживает снос модели, как паспорт переживает
-- предприятие, которое его набрало.
ALTER TABLE "Product" ADD CONSTRAINT "Product_parentId_fkey"
  FOREIGN KEY ("parentId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
