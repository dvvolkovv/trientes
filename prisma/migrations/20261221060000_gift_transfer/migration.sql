-- Подарок билета и абонемента с передачей владения (слайс HR).
-- Аддитивно: поколение токена абонемента начинается с 1, то есть живые карточки
-- открываются по прежним ссылкам, и бэкфилла не требуется.

CREATE TYPE "GiftKind" AS ENUM ('CLASS_BOOKING', 'PASS');

ALTER TABLE "Pass" ADD COLUMN "tokenGen" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "Gift" (
    "id" TEXT NOT NULL,
    "kind" "GiftKind" NOT NULL,
    "bookingId" TEXT,
    "passId" TEXT,
    "giverUserId" TEXT NOT NULL,
    "recipientUserId" TEXT,
    "recipientEmail" TEXT,
    "message" TEXT,
    "hideGiver" BOOLEAN NOT NULL DEFAULT false,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedByUserId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Gift_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Gift_tokenHash_key" ON "Gift"("tokenHash");
CREATE INDEX "Gift_giverUserId_createdAt_idx" ON "Gift"("giverUserId", "createdAt");
CREATE INDEX "Gift_recipientUserId_createdAt_idx" ON "Gift"("recipientUserId", "createdAt");
CREATE INDEX "Gift_bookingId_idx" ON "Gift"("bookingId");
CREATE INDEX "Gift_passId_idx" ON "Gift"("passId");

ALTER TABLE "Gift" ADD CONSTRAINT "Gift_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "ClassBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Gift" ADD CONSTRAINT "Gift_passId_fkey" FOREIGN KEY ("passId") REFERENCES "Pass"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Gift" ADD CONSTRAINT "Gift_giverUserId_fkey" FOREIGN KEY ("giverUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Gift" ADD CONSTRAINT "Gift_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Gift" ADD CONSTRAINT "Gift_acceptedByUserId_fkey" FOREIGN KEY ("acceptedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
