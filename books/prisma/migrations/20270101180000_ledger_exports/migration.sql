-- Выгрузки журнала в DATEV, Xero, QuickBooks и SAF-T из панели (слайс KR).
ALTER TABLE "Tenant" ADD COLUMN "exportSettings" JSONB,
ADD COLUMN "legalName" TEXT,
ADD COLUMN "registrationNumber" TEXT,
ADD COLUMN "taxNumber" TEXT,
ADD COLUMN "street" TEXT,
ADD COLUMN "city" TEXT,
ADD COLUMN "postalCode" TEXT;
