-- Налоговая часть странового профиля (слайс HA). Аддитивно, без бэкфилла: налоговой части
-- у профилей не было, а выдать подсказки из кода за проверенный профиль страны значило бы
-- придумать проверку, которой не было (прецеденты AR, DR, DV, EI).
ALTER TABLE "CountryProfile"
  ADD COLUMN "taxRates" JSONB,
  ADD COLUMN "taxRegimeSuggested" TEXT,
  ADD COLUMN "taxCurrency" TEXT,
  ADD COLUMN "smallBusinessLimit" INTEGER,
  ADD COLUMN "smallBusinessNote" TEXT,
  ADD COLUMN "ossLimit" INTEGER,
  ADD COLUMN "cashRegisterLimit" INTEGER,
  ADD COLUMN "bookkeeping" TEXT,
  ADD COLUMN "bookkeepingLimit" INTEGER,
  ADD COLUMN "vatFiling" TEXT,
  ADD COLUMN "filingNote" TEXT,
  ADD COLUMN "receiptFields" TEXT[],
  ADD COLUMN "taxReviewedOn" TIMESTAMP(3),
  ADD COLUMN "taxReviewedNote" TEXT;
