-- Черновик паспорта и подпись публикации в облако Trientes (ТЗ WPP, раздел 9.1), слайс DH.
ALTER TABLE "Product" ADD COLUMN "publishedAt" TIMESTAMP(3);
ALTER TABLE "Product" ADD COLUMN "publishedById" TEXT;
ALTER TABLE "Product" ADD COLUMN "publishConsentVersion" TEXT;

-- Прежние паспорта были публичны с первого сохранения (решение BB): объявить их
-- черновиками значило бы снять с каталога живые страницы. Подпись при этом остаётся
-- пустой — её не было, и вписать её значило бы приписать человеку согласие, которого он
-- не давал (прецедент AR: наверстанное дело заводится решённым, но без решения).
UPDATE "Product" SET "publishedAt" = "createdAt" WHERE "publishedAt" IS NULL;

CREATE INDEX "Product_publishedAt_idx" ON "Product"("publishedAt");
