-- Фирменный QR предприятия (слайс HD). Аддитивно, без бэкфилла: пусто означает
-- «настройки нет», и код рисуется обычным — вид живых кодов не меняется.
ALTER TABLE "Company" ADD COLUMN "qrColor" TEXT;
ALTER TABLE "Company" ADD COLUMN "qrCornerColor" TEXT;
ALTER TABLE "Company" ADD COLUMN "qrLogoUrl" TEXT;
ALTER TABLE "Company" ADD COLUMN "qrLogoSize" TEXT;
ALTER TABLE "Company" ADD COLUMN "qrCaption" TEXT;
