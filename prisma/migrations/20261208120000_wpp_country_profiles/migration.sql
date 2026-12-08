-- Страновые профили (ТЗ WPP 17, слайс EP). Аддитивно, без бэкфилла: правил стран у нас
-- не было, и приписать их задним числом значило бы выдать наш черновик за норму.

ALTER TABLE "Product" ADD COLUMN "hsCode" TEXT;
ALTER TABLE "Product" ADD COLUMN "originCountry" TEXT;

CREATE TABLE "CountryProfile" (
    "id" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "requiredMarks" TEXT[],
    "requiredLanguages" TEXT[],
    "requiresHsCode" BOOLEAN NOT NULL DEFAULT false,
    "requiresOrigin" BOOLEAN NOT NULL DEFAULT false,
    "minReturnDays" INTEGER,
    "minWarrantyMonths" INTEGER,
    "unitSystem" TEXT NOT NULL DEFAULT 'METRIC',
    "cryptoRestricted" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "reviewedOn" TIMESTAMP(3),
    "reviewedNote" TEXT,
    "rulesChangedAt" TIMESTAMP(3),
    "tasksSweptAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CountryProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CountryProfile_country_key" ON "CountryProfile"("country");
CREATE INDEX "CountryProfile_active_country_idx" ON "CountryProfile"("active", "country");

ALTER TABLE "CountryProfile" ADD CONSTRAINT "CountryProfile_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
