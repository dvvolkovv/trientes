-- Слайс DN: мини-паспорт частного лица (ТЗ WPP раздел 20).
-- Аддитивная: одна таблица и одно значение enum. Прежние строки не трогаются.

ALTER TYPE "AdminNotificationKind" ADD VALUE 'MINI_REPORTED';

CREATE TABLE "MiniPassport" (
    "id" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "categoryKey" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(12,3),
    "price" DECIMAL(12,2),
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "negotiable" BOOLEAN NOT NULL DEFAULT false,
    "handover" TEXT[],
    "zoneLat" DOUBLE PRECISION,
    "zoneLon" DOUBLE PRECISION,
    "zoneLabel" TEXT,
    "radiusKm" INTEGER NOT NULL DEFAULT 5,
    "photos" JSONB,
    "videoUrl" TEXT,
    "termDays" INTEGER NOT NULL DEFAULT 14,
    "publishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "expiryNotifiedAt" TIMESTAMP(3),
    "soldOutAt" TIMESTAMP(3),
    "moderation" TEXT,
    "moderationNote" TEXT,
    "homeFoodAck" BOOLEAN NOT NULL DEFAULT false,
    "suspendedAt" TIMESTAMP(3),
    "suspendReason" TEXT,
    "suspendedById" TEXT,
    "movedToProductId" TEXT,
    "movedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MiniPassport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MiniPassport_authorUserId_createdAt_idx" ON "MiniPassport"("authorUserId", "createdAt");
CREATE INDEX "MiniPassport_publishedAt_expiresAt_idx" ON "MiniPassport"("publishedAt", "expiresAt");
CREATE INDEX "MiniPassport_categoryKey_publishedAt_idx" ON "MiniPassport"("categoryKey", "publishedAt");

ALTER TABLE "MiniPassport" ADD CONSTRAINT "MiniPassport_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MiniPassport" ADD CONSTRAINT "MiniPassport_suspendedById_fkey" FOREIGN KEY ("suspendedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
