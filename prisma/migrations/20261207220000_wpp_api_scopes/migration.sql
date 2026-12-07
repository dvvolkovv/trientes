-- Права ключа API предприятия (ТЗ 16.2, слайс EM).
--
-- Бэкфилл выдаёт прежним ключам ровно те два права, которыми они работали (чеки и
-- события): приписать ключу право, которого у него не было, значило бы расширить доступ
-- задним числом (прецеденты AR, DR, DV).
ALTER TABLE "MerchantApiKey" ADD COLUMN "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "MerchantApiKey" SET "scopes" = ARRAY['sales:read','events:read'] WHERE cardinality("scopes") = 0;
