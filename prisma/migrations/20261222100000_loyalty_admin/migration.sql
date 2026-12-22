-- Слайс IE: админка программы лояльности.
-- Аддитивная миграция. Бэкфилл уровней — перенос тех же четырёх значений из кода
-- (`src/lib/loyalty/levels.ts`) на новое место, а не придуманный факт.

ALTER TYPE "AdminAction" ADD VALUE IF NOT EXISTS 'SET_LOYALTY_LEVEL';
ALTER TYPE "AdminAction" ADD VALUE IF NOT EXISTS 'SET_LOYALTY_PROGRAM';

CREATE TABLE IF NOT EXISTS "LoyaltyProgram" (
  "id" TEXT NOT NULL DEFAULT 'program',
  "currency" TEXT NOT NULL DEFAULT 'EUR',
  "turnoverDays" INTEGER NOT NULL DEFAULT 365,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedById" TEXT,
  CONSTRAINT "LoyaltyProgram_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "LoyaltyLevel" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "title" TEXT,
  "minTurnover" DECIMAL(18,2) NOT NULL,
  "bonusPercent" DECIMAL(5,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LoyaltyLevel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "LoyaltyLevel_key_key" ON "LoyaltyLevel"("key");
CREATE INDEX IF NOT EXISTS "LoyaltyLevel_minTurnover_idx" ON "LoyaltyLevel"("minTurnover");

DO $$ BEGIN
  ALTER TABLE "LoyaltyProgram" ADD CONSTRAINT "LoyaltyProgram_updatedById_fkey"
    FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
INSERT INTO "LoyaltyLevel" ("id","key","minTurnover","bonusPercent","createdAt","updatedAt")
VALUES
  (gen_random_uuid()::text,'base',0,0,NOW(),NOW()),
  (gen_random_uuid()::text,'silver',500,0.25,NOW(),NOW()),
  (gen_random_uuid()::text,'gold',5000,0.5,NOW(),NOW()),
  (gen_random_uuid()::text,'platinum',25000,1,NOW(),NOW())
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "LoyaltyProgram" ("id","currency","turnoverDays","updatedAt")
VALUES ('program','EUR',365,NOW()) ON CONFLICT ("id") DO NOTHING;
