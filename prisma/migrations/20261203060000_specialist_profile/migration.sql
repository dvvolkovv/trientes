-- Профиль специалиста и его переписка (слайс DB).
-- Аддитивно: новые таблицы и перечисление, прежних строк не трогаем.

CREATE TYPE "SpecialistSide" AS ENUM ('SPECIALIST', 'CUSTOMER');

CREATE TABLE "SpecialistProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "skills" TEXT[],
    "headline" TEXT,
    "about" TEXT,
    "priceText" TEXT,
    "zoneLat" DOUBLE PRECISION,
    "zoneLon" DOUBLE PRECISION,
    "zoneLabel" TEXT,
    "radiusKm" INTEGER NOT NULL DEFAULT 5,
    "timezone" TEXT,
    "availability" JSONB,
    "availableNow" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SpecialistProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SpecialistProfile_userId_key" ON "SpecialistProfile"("userId");
CREATE INDEX "SpecialistProfile_enabled_idx" ON "SpecialistProfile"("enabled");

ALTER TABLE "SpecialistProfile" ADD CONSTRAINT "SpecialistProfile_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SpecialistThread" (
    "id" TEXT NOT NULL,
    "specialistUserId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "specialistReadAt" TIMESTAMP(3),
    "customerReadAt" TIMESTAMP(3),
    "blockedAt" TIMESTAMP(3),
    "blockReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SpecialistThread_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SpecialistThread_specialistUserId_customerUserId_key"
    ON "SpecialistThread"("specialistUserId", "customerUserId");
CREATE INDEX "SpecialistThread_specialistUserId_lastMessageAt_idx"
    ON "SpecialistThread"("specialistUserId", "lastMessageAt");
CREATE INDEX "SpecialistThread_customerUserId_lastMessageAt_idx"
    ON "SpecialistThread"("customerUserId", "lastMessageAt");

ALTER TABLE "SpecialistThread" ADD CONSTRAINT "SpecialistThread_specialistUserId_fkey"
    FOREIGN KEY ("specialistUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpecialistThread" ADD CONSTRAINT "SpecialistThread_customerUserId_fkey"
    FOREIGN KEY ("customerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SpecialistMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "side" "SpecialistSide" NOT NULL,
    "authorUserId" TEXT,
    "body" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SpecialistMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SpecialistMessage_threadId_createdAt_idx" ON "SpecialistMessage"("threadId", "createdAt");

ALTER TABLE "SpecialistMessage" ADD CONSTRAINT "SpecialistMessage_threadId_fkey"
    FOREIGN KEY ("threadId") REFERENCES "SpecialistThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpecialistMessage" ADD CONSTRAINT "SpecialistMessage_authorUserId_fkey"
    FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
