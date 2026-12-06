-- Слайс EA: лист ожидания и срок отмены записи.
-- Аддитивно, без бэкфилла: прежним записям «поздняя отмена» задним числом не приписываем —
-- её не считали, и запись об этом была бы придуманным фактом (прецеденты AR, DR).

CREATE TYPE "ClassWaitlistStatus" AS ENUM ('WAITING', 'OFFERED', 'CONVERTED', 'LEFT', 'EXPIRED');

ALTER TABLE "ProductOffer"
  ADD COLUMN "cancelCutoffHours" INTEGER,
  ADD COLUMN "cancelPolicy" TEXT;

ALTER TABLE "ClassBooking"
  ADD COLUMN "lateCancel" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ClassWaitlist" (
  "id" TEXT NOT NULL,
  "slotId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "ClassWaitlistStatus" NOT NULL DEFAULT 'WAITING',
  "offeredAt" TIMESTAMP(3),
  "holdUntil" TIMESTAMP(3),
  "leftAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ClassWaitlist_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClassWaitlist_slotId_userId_key" ON "ClassWaitlist"("slotId", "userId");
CREATE INDEX "ClassWaitlist_slotId_status_createdAt_idx" ON "ClassWaitlist"("slotId", "status", "createdAt");
CREATE INDEX "ClassWaitlist_userId_status_idx" ON "ClassWaitlist"("userId", "status");
CREATE INDEX "ClassWaitlist_status_holdUntil_idx" ON "ClassWaitlist"("status", "holdUntil");

ALTER TABLE "ClassWaitlist" ADD CONSTRAINT "ClassWaitlist_slotId_fkey"
  FOREIGN KEY ("slotId") REFERENCES "ClassSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassWaitlist" ADD CONSTRAINT "ClassWaitlist_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
