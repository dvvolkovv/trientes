-- Слайс GH: общий поток уведомлений человека.
-- Аддитивно и без бэкфилла: прежним уведомлениям записи задним числом не заводим
-- (прецеденты AR, DR, DV, EI), а умолчания настроек пусты — поведение живых
-- записей не меняется.

ALTER TABLE "User" ADD COLUMN "timezone" TEXT;
ALTER TABLE "User" ADD COLUMN "quietFrom" INTEGER;
ALTER TABLE "User" ADD COLUMN "quietTo" INTEGER;
ALTER TABLE "User" ADD COLUMN "notifyDailyLimit" INTEGER;

CREATE TABLE "UserNotification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "companyId" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "url" TEXT,
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "heldReason" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserNotification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "UserNotification_userId_createdAt_idx" ON "UserNotification"("userId", "createdAt");
CREATE INDEX "UserNotification_userId_readAt_idx" ON "UserNotification"("userId", "readAt");
CREATE INDEX "UserNotification_userId_source_createdAt_idx" ON "UserNotification"("userId", "source", "createdAt");
CREATE INDEX "UserNotification_userId_deliveredAt_idx" ON "UserNotification"("userId", "deliveredAt");

ALTER TABLE "UserNotification" ADD CONSTRAINT "UserNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserNotification" ADD CONSTRAINT "UserNotification_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
