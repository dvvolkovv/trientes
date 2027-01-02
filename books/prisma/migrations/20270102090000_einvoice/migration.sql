-- Электронный счёт EN 16931 (слайс LG).
ALTER TABLE "Counterparty" ADD COLUMN "street" TEXT, ADD COLUMN "city" TEXT, ADD COLUMN "postalCode" TEXT,
  ADD COLUMN "endpointScheme" TEXT, ADD COLUMN "endpointId" TEXT, ADD COLUMN "buyerReference" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "einvoiceSettings" JSONB;
ALTER TABLE "Invoice" ADD COLUMN "einvoice" JSONB;
