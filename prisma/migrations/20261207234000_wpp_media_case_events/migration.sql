-- Виды события журнала дела для жалобы правообладателя (слайс EK).
-- Отдельной миграцией, потому что добавление значений enum не идёт в одной
-- транзакции с их использованием (тот же порядок, что у `product_case_kinds`).
ALTER TYPE "CaseEventKind" ADD VALUE 'MEDIA_HELD';
ALTER TYPE "CaseEventKind" ADD VALUE 'MEDIA_RESTORED';
