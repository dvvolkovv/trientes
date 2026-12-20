-- Слайс HL: табель и начисления.
-- Аддитивно: новая единица ставки «процент с продаж» и отметки рабочего времени.
-- Бэкфилла нет: отметок не было, и приписать их задним числом значило бы придумать факт.

ALTER TYPE "RateUnit" ADD VALUE IF NOT EXISTS 'PERCENT';

CREATE TABLE IF NOT EXISTS "WorkEntry" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "note" TEXT,
    "authorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "WorkEntry_companyId_userId_day_key" ON "WorkEntry"("companyId", "userId", "day");
CREATE INDEX IF NOT EXISTS "WorkEntry_companyId_day_idx" ON "WorkEntry"("companyId", "day");
CREATE INDEX IF NOT EXISTS "WorkEntry_userId_day_idx" ON "WorkEntry"("userId", "day");

ALTER TABLE "WorkEntry" ADD CONSTRAINT "WorkEntry_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkEntry" ADD CONSTRAINT "WorkEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkEntry" ADD CONSTRAINT "WorkEntry_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
