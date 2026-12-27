CREATE TABLE "LifeTrip" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "fromDay" TEXT NOT NULL,
    "toDay" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LifeTrip_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LifeTrip_tokenHash_key" ON "LifeTrip"("tokenHash");
CREATE INDEX "LifeTrip_userId_createdAt_idx" ON "LifeTrip"("userId", "createdAt");
ALTER TABLE "LifeTrip" ADD CONSTRAINT "LifeTrip_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
