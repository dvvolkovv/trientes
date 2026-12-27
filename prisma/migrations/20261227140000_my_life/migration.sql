ALTER TABLE "User" ADD COLUMN "lifeEnabledAt" TIMESTAMP(3), ADD COLUMN "lifeConsentVersion" TEXT;

CREATE TABLE "LifeMark" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lat" DOUBLE PRECISION,
    "lon" DOUBLE PRECISION,
    "placeLabel" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LifeMark_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LifeMark_userId_at_idx" ON "LifeMark"("userId", "at");
ALTER TABLE "LifeMark" ADD CONSTRAINT "LifeMark_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "LifeHidden" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LifeHidden_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LifeHidden_userId_kind_refId_key" ON "LifeHidden"("userId", "kind", "refId");
ALTER TABLE "LifeHidden" ADD CONSTRAINT "LifeHidden_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
