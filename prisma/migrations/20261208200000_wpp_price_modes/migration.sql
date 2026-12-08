-- CreateEnum
CREATE TYPE "OfferPriceMode" AS ENUM ('FIXED', 'TIERED', 'NEGOTIABLE', 'ON_REQUEST', 'MIXED');

-- CreateEnum
CREATE TYPE "PriceRequestKind" AS ENUM ('WHOLESALE', 'RETAIL');

-- AlterTable
ALTER TABLE "PriceRequest" ADD COLUMN     "agreedCurrency" TEXT,
ADD COLUMN     "agreedPrice" DECIMAL(18,2),
ADD COLUMN     "agreedQty" DECIMAL(18,3),
ADD COLUMN     "agreedUntil" TIMESTAMP(3),
ADD COLUMN     "buyerUserId" TEXT,
ADD COLUMN     "kind" "PriceRequestKind" NOT NULL DEFAULT 'WHOLESALE',
ADD COLUMN     "offerId" TEXT,
ADD COLUMN     "replyBy" TIMESTAMP(3),
ALTER COLUMN "buyerCompanyId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ProductOffer" ADD COLUMN     "negotiateFromQty" DECIMAL(18,3),
ADD COLUMN     "negotiateMinPrice" DECIMAL(18,2),
ADD COLUMN     "negotiateReplyHours" INTEGER,
ADD COLUMN     "priceMode" "OfferPriceMode" NOT NULL DEFAULT 'FIXED';

-- CreateTable
CREATE TABLE "OfferPriceTier" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "minQty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,2),
    "discountPercent" DECIMAL(5,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfferPriceTier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OfferPriceTier_offerId_idx" ON "OfferPriceTier"("offerId");

-- CreateIndex
CREATE UNIQUE INDEX "OfferPriceTier_offerId_minQty_key" ON "OfferPriceTier"("offerId", "minQty");

-- CreateIndex
CREATE INDEX "PriceRequest_buyerUserId_status_idx" ON "PriceRequest"("buyerUserId", "status");

-- CreateIndex
CREATE INDEX "PriceRequest_offerId_status_idx" ON "PriceRequest"("offerId", "status");

-- AddForeignKey
ALTER TABLE "OfferPriceTier" ADD CONSTRAINT "OfferPriceTier_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "ProductOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceRequest" ADD CONSTRAINT "PriceRequest_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "ProductOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceRequest" ADD CONSTRAINT "PriceRequest_buyerUserId_fkey" FOREIGN KEY ("buyerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

