-- Слайс ES: шаблоны политик паспорта (ТЗ WPP 19.2–19.3).
-- Аддитивно и без бэкфилла: живым паспортам политику задним числом не приписываем —
-- её не было, и запись была бы придуманным фактом (прецеденты AR, DR, DV, EI).

CREATE TABLE "PolicyTemplate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolicyTemplate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PolicyTemplate_companyId_name_key" ON "PolicyTemplate"("companyId", "name");
CREATE INDEX "PolicyTemplate_companyId_archivedAt_idx" ON "PolicyTemplate"("companyId", "archivedAt");

ALTER TABLE "PolicyTemplate" ADD CONSTRAINT "PolicyTemplate_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Product" ADD COLUMN "policyId" TEXT;
ALTER TABLE "Product" ADD COLUMN "policyPreset" TEXT;
ALTER TABLE "Product" ADD COLUMN "policyVersion" INTEGER;

ALTER TABLE "Product" ADD CONSTRAINT "Product_policyId_fkey"
    FOREIGN KEY ("policyId") REFERENCES "PolicyTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
