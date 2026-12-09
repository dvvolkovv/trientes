-- Слайс EY: партии, серии и срок годности в остатке (ТЗ WPP раздел 7, строка «Партия,
-- серия, срок годности»; раздел 12.3). Аддитивно: прежние остатки получают пустой ключ
-- партии и «срок без срока», то есть ведут себя ровно как до слайса.
CREATE TABLE "ProductLot" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "producedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "note" TEXT,
  "archivedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProductLot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductLot_companyId_productId_code_key" ON "ProductLot"("companyId", "productId", "code");
CREATE INDEX "ProductLot_companyId_expiresAt_idx" ON "ProductLot"("companyId", "expiresAt");
CREATE INDEX "ProductLot_productId_idx" ON "ProductLot"("productId");

ALTER TABLE "ProductLot" ADD CONSTRAINT "ProductLot_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductLot" ADD CONSTRAINT "ProductLot_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductLot" ADD CONSTRAINT "ProductLot_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Остаток: партия, производный ключ и снимок срока. Ключ — строка, а не nullable-колонка:
-- NULL в UNIQUE у Postgres ничего не держит, и upsert завёл бы второй «остаток без партии».
ALTER TABLE "StockBalance"
  ADD COLUMN "lotId" TEXT,
  ADD COLUMN "lotKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "expiresAt" TIMESTAMP(3) NOT NULL DEFAULT '9999-12-31 00:00:00';

DROP INDEX "StockBalance_warehouseId_productId_key";
CREATE UNIQUE INDEX "StockBalance_warehouseId_productId_lotKey_key" ON "StockBalance"("warehouseId", "productId", "lotKey");
CREATE INDEX "StockBalance_productId_expiresAt_idx" ON "StockBalance"("productId", "expiresAt");
CREATE INDEX "StockBalance_lotId_idx" ON "StockBalance"("lotId");
ALTER TABLE "StockBalance" ADD CONSTRAINT "StockBalance_lotId_fkey"
  FOREIGN KEY ("lotId") REFERENCES "ProductLot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StockMovement" ADD COLUMN "lotId" TEXT;
CREATE INDEX "StockMovement_lotId_idx" ON "StockMovement"("lotId");
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_lotId_fkey"
  FOREIGN KEY ("lotId") REFERENCES "ProductLot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Строка чека: ссылка плюс снимок кода и срока — партию могут архивировать, а чек неизменяем.
ALTER TABLE "SaleLine"
  ADD COLUMN "lotId" TEXT,
  ADD COLUMN "lotCode" TEXT,
  ADD COLUMN "lotExpiresAt" TIMESTAMP(3);
CREATE INDEX "SaleLine_lotId_idx" ON "SaleLine"("lotId");
ALTER TABLE "SaleLine" ADD CONSTRAINT "SaleLine_lotId_fkey"
  FOREIGN KEY ("lotId") REFERENCES "ProductLot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Выключатель учёта партий у предложения продавца.
ALTER TABLE "ProductOffer" ADD COLUMN "lotTracking" BOOLEAN NOT NULL DEFAULT false;
