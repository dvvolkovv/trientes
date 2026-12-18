-- Слайс GS: виды деятельности и переопределения модулей у компании.
-- Аддитивно и без бэкфилла здесь: перенос живых компаний по их же фактам делает
-- scripts/backfill-company-modules.ts (приписать виды деятельности умолчанием значило бы
-- решить за владельца, а пустой список читается как «показываем всё» — fail-open).
ALTER TABLE "Company" ADD COLUMN "activities" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Company" ADD COLUMN "moduleOverrides" JSONB;
