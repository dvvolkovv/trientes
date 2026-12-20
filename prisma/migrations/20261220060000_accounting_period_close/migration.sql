-- Закрытый месяц бухгалтерии (слайс HO). Аддитивно, без бэкфилла: закрытий не было,
-- и объявить прошлые месяцы закрытыми задним числом значило бы придумать заявление,
-- которого никто не делал (прецеденты AR, DR, DV, EI).
CREATE TABLE "AccountingPeriodClose" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,
    "note" TEXT,
    "currency" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,
    "reopenReason" TEXT,

    CONSTRAINT "AccountingPeriodClose_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AccountingPeriodClose_companyId_month_key" ON "AccountingPeriodClose"("companyId", "month");
CREATE INDEX "AccountingPeriodClose_companyId_closedAt_idx" ON "AccountingPeriodClose"("companyId", "closedAt");

ALTER TABLE "AccountingPeriodClose" ADD CONSTRAINT "AccountingPeriodClose_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccountingPeriodClose" ADD CONSTRAINT "AccountingPeriodClose_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AccountingPeriodClose" ADD CONSTRAINT "AccountingPeriodClose_reopenedById_fkey" FOREIGN KEY ("reopenedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
