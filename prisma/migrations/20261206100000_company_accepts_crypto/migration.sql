-- Принимает ли предприятие криптовалюту (решение владельца 6 декабря).
-- Набор монет отдаёт только эквайринг; отметки продавца публично не читаются.
ALTER TABLE "Company" ADD COLUMN "acceptsCrypto" BOOLEAN NOT NULL DEFAULT false;

-- Наверстывание: предприятие, которое что-то отмечало или подключило приём
-- платежей, крипту принимает. Иначе выкладка молча сняла бы плитку у живых
-- карточек (прецедент бэкфилла публикации паспортов в DH).
UPDATE "Company" c SET "acceptsCrypto" = true
WHERE cardinality(c."acceptedCoinIds") > 0
   OR cardinality(c."acceptedCardIds") > 0
   OR EXISTS (SELECT 1 FROM "CompanyPayLink" p WHERE p."companyId" = c."id");

-- Монеты могли быть отмечены только у точки: предприятие всё равно принимает.
UPDATE "Company" c SET "acceptsCrypto" = true
WHERE c."acceptsCrypto" = false
  AND EXISTS (
    SELECT 1 FROM "CompanyPoint" pt
    WHERE pt."companyId" = c."id"
      AND (cardinality(pt."acceptedCoinIds") > 0 OR cardinality(pt."acceptedCardIds") > 0)
  );
