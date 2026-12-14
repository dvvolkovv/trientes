-- CreateEnum
CREATE TYPE "CompanyOfferKind" AS ENUM ('JOB', 'GIG', 'PARTNERSHIP');

-- CreateEnum
CREATE TYPE "CompanyOfferStatus" AS ENUM ('SENT', 'ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "CompanyOfferSide" AS ENUM ('COMPANY', 'PERSON');

-- CreateEnum
CREATE TYPE "CvScope" AS ENUM ('FULL', 'NO_CONTACTS');

-- AlterEnum
ALTER TYPE "AdminNotificationKind" ADD VALUE 'COMPANY_OFFER_REPORTED';

-- AlterTable
ALTER TABLE "SpecialistProfile" ADD COLUMN     "offerCities" TEXT[],
ADD COLUMN     "offerCountries" TEXT[],
ADD COLUMN     "offerKinds" TEXT[],
ADD COLUMN     "offerServiceIds" TEXT[],
ADD COLUMN     "openToOffers" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CompanyOffer" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "specialistUserId" TEXT NOT NULL,
    "kind" "CompanyOfferKind" NOT NULL DEFAULT 'JOB',
    "status" "CompanyOfferStatus" NOT NULL DEFAULT 'SENT',
    "message" TEXT NOT NULL,
    "serviceId" TEXT,
    "sentById" TEXT,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "reportedAt" TIMESTAMP(3),
    "reportReason" TEXT,
    "cvScope" "CvScope",
    "cvSentAt" TIMESTAMP(3),
    "cvRevokedAt" TIMESTAMP(3),
    "companyReadAt" TIMESTAMP(3),
    "personReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyOfferMessage" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "side" "CompanyOfferSide" NOT NULL,
    "authorUserId" TEXT,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyOfferMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyOffer_specialistUserId_lastMessageAt_idx" ON "CompanyOffer"("specialistUserId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "CompanyOffer_companyId_lastMessageAt_idx" ON "CompanyOffer"("companyId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyOffer_companyId_specialistUserId_key" ON "CompanyOffer"("companyId", "specialistUserId");

-- CreateIndex
CREATE INDEX "CompanyOfferMessage_offerId_createdAt_idx" ON "CompanyOfferMessage"("offerId", "createdAt");

-- AddForeignKey
ALTER TABLE "CompanyOffer" ADD CONSTRAINT "CompanyOffer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyOffer" ADD CONSTRAINT "CompanyOffer_specialistUserId_fkey" FOREIGN KEY ("specialistUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyOffer" ADD CONSTRAINT "CompanyOffer_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "SpecialistService"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyOffer" ADD CONSTRAINT "CompanyOffer_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyOfferMessage" ADD CONSTRAINT "CompanyOfferMessage_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "CompanyOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyOfferMessage" ADD CONSTRAINT "CompanyOfferMessage_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

