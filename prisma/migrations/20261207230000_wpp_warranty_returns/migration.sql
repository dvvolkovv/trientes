-- AlterTable
ALTER TABLE "ClassBooking" ADD COLUMN     "movedAt" TIMESTAMP(3),
ADD COLUMN     "movedFromSlotId" TEXT;

-- AlterTable
ALTER TABLE "OfferCountryTerms" ADD COLUMN     "warrantyMonths" INTEGER,
ADD COLUMN     "warrantyTerms" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "warrantyMonths" INTEGER,
ADD COLUMN     "warrantyTerms" TEXT;

-- AlterTable
ALTER TABLE "ProductOffer" ADD COLUMN     "providerCancelTerms" TEXT,
ADD COLUMN     "returnDays" INTEGER,
ADD COLUMN     "returnPolicy" TEXT,
ADD COLUMN     "warrantyMonths" INTEGER,
ADD COLUMN     "warrantyTerms" TEXT;

