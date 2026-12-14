-- Направления услуг специалиста (слайс GF).
-- Аддитивно + переезд: у каждого существующего профиля заводится одно направление
-- из его же полей. Это не выдуманный факт, а те же значения на новом месте
-- (прецеденты: бэкфилл владельцев CompanyMember фазы 10, publishedAt = createdAt в DH).

CREATE TYPE "SpecialistServiceStatus" AS ENUM ('ACTIVE', 'PAUSED', 'HIDDEN');

CREATE TABLE "SpecialistService" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "skill" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "about" TEXT,
    "priceText" TEXT,
    "onsite" BOOLEAN NOT NULL DEFAULT true,
    "atPlace" BOOLEAN NOT NULL DEFAULT false,
    "online" BOOLEAN NOT NULL DEFAULT false,
    "zoneLat" DOUBLE PRECISION,
    "zoneLon" DOUBLE PRECISION,
    "zoneLabel" TEXT,
    "radiusKm" INTEGER NOT NULL DEFAULT 5,
    "availability" JSONB,
    "availableNow" BOOLEAN NOT NULL DEFAULT true,
    "status" "SpecialistServiceStatus" NOT NULL DEFAULT 'HIDDEN',
    "asSelf" BOOLEAN NOT NULL DEFAULT true,
    "companyIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpecialistService_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SpecialistService_userId_idx" ON "SpecialistService"("userId");
CREATE INDEX "SpecialistService_status_zoneLat_zoneLon_idx" ON "SpecialistService"("status", "zoneLat", "zoneLon");

ALTER TABLE "SpecialistService" ADD CONSTRAINT "SpecialistService_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Переезд: одно направление на профиль. Профессия — первая из набора (у живых
-- профилей их по одной); профиль без профессии получает "other": направление без
-- рода работы отбору не отвечает, а терять профиль молча нельзя. Заголовок —
-- прежний `headline`, а если его не было, пустая строка: вписать сюда английское
-- слово значило бы выдать его за слова человека (болезнь AU), и карточка в этом
-- случае показывает название профессии.
INSERT INTO "SpecialistService" (
    "id", "userId", "skill", "title", "about", "priceText",
    "onsite", "atPlace", "online",
    "zoneLat", "zoneLon", "zoneLabel", "radiusKm",
    "availability", "availableNow", "status", "asSelf", "companyIds",
    "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid()::text,
    p."userId",
    COALESCE(p."skills"[1], 'other'),
    COALESCE(NULLIF(p."headline", ''), ''),
    p."about",
    p."priceText",
    true, false, false,
    p."zoneLat", p."zoneLon", p."zoneLabel", p."radiusKm",
    p."availability", p."availableNow",
    CASE WHEN p."enabled" THEN 'ACTIVE'::"SpecialistServiceStatus" ELSE 'HIDDEN'::"SpecialistServiceStatus" END,
    true, ARRAY[]::TEXT[],
    p."createdAt", p."updatedAt"
FROM "SpecialistProfile" p;
