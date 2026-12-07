-- CreateEnum
CREATE TYPE "ProductExportClass" AS ENUM ('NORMAL', 'DUAL_USE');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "exportBannedCountries" TEXT[],
ADD COLUMN     "exportClass" "ProductExportClass" NOT NULL DEFAULT 'NORMAL',
ADD COLUMN     "exportCodes" TEXT,
ADD COLUMN     "exportMinAge" INTEGER,
ADD COLUMN     "exportNote" TEXT,
ADD COLUMN     "exportRequiresEndUse" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "exportRequiresKyc" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "exportRequiresLicense" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "exportReviewCountries" TEXT[];

-- AlterTable
ALTER TABLE "ProductOffer" ADD COLUMN     "exportHoldAt" TIMESTAMP(3),
ADD COLUMN     "exportHoldReason" TEXT,
ADD COLUMN     "sellChannels" TEXT[],
ADD COLUMN     "sellCountries" TEXT[];

-- AlterTable
ALTER TABLE "SellerAccessRequest" ADD COLUMN     "channels" TEXT[],
ADD COLUMN     "countries" TEXT[],
ADD COLUMN     "countryDecisions" JSONB,
ADD COLUMN     "endUseNote" TEXT;

