-- Видеокурс: уроки, доступ, устройства (слайс EC).
-- Аддитивная миграция: ни одной строки не переписывает.

CREATE TYPE "CourseAccessSource" AS ENUM ('SALE', 'MANUAL');

ALTER TABLE "ProductOffer" ADD COLUMN "courseAccessDays" INTEGER;
ALTER TABLE "ProductOffer" ADD COLUMN "courseDeviceLimit" INTEGER;

CREATE TABLE "CourseLesson" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "videoPath" TEXT,
    "durationMin" INTEGER,
    "freePreview" BOOLEAN NOT NULL DEFAULT false,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CourseLesson_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CourseLesson_productId_position_idx" ON "CourseLesson"("productId", "position");
ALTER TABLE "CourseLesson" ADD CONSTRAINT "CourseLesson_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CourseAccess" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "source" "CourseAccessSource" NOT NULL,
    "saleId" TEXT,
    "offerId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "deviceLimit" INTEGER,
    "grantedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CourseAccess_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseAccess_productId_userId_key" ON "CourseAccess"("productId", "userId");
CREATE INDEX "CourseAccess_userId_createdAt_idx" ON "CourseAccess"("userId", "createdAt");
CREATE INDEX "CourseAccess_companyId_createdAt_idx" ON "CourseAccess"("companyId", "createdAt");
CREATE INDEX "CourseAccess_productId_revokedAt_idx" ON "CourseAccess"("productId", "revokedAt");
CREATE INDEX "CourseAccess_offerId_idx" ON "CourseAccess"("offerId");
ALTER TABLE "CourseAccess" ADD CONSTRAINT "CourseAccess_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseAccess" ADD CONSTRAINT "CourseAccess_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseAccess" ADD CONSTRAINT "CourseAccess_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourseAccess" ADD CONSTRAINT "CourseAccess_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CourseAccess" ADD CONSTRAINT "CourseAccess_offerId_fkey"
  FOREIGN KEY ("offerId") REFERENCES "ProductOffer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CourseAccess" ADD CONSTRAINT "CourseAccess_grantedById_fkey"
  FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CourseDevice" (
    "id" TEXT NOT NULL,
    "accessId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "label" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CourseDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CourseDevice_accessId_keyHash_key" ON "CourseDevice"("accessId", "keyHash");
CREATE INDEX "CourseDevice_accessId_lastSeenAt_idx" ON "CourseDevice"("accessId", "lastSeenAt");
ALTER TABLE "CourseDevice" ADD CONSTRAINT "CourseDevice_accessId_fkey"
  FOREIGN KEY ("accessId") REFERENCES "CourseAccess"("id") ON DELETE CASCADE ON UPDATE CASCADE;
