-- Свой штамп прогона подробностей бирж (слайс CZ).
-- Аддитивно: колонка nullable, бэкфилла нет — не спрошенная биржа идёт в
-- начало очереди по построению.
ALTER TABLE "Exchange" ADD COLUMN "detailsFetchedAt" TIMESTAMP(3);
