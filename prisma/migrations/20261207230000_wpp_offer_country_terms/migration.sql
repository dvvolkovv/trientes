-- CreateTable
CREATE TABLE "OfferCountryTerms" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "price" DECIMAL(18,2),
    "currency" TEXT,
    "taxPercent" DECIMAL(4,1),
    "cashbackPercent" DECIMAL(5,2),
    "deliveryDays" INTEGER,
    "deliveryNote" TEXT,
    "returnDays" INTEGER,
    "returnPolicy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfferCountryTerms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OfferCountryTerms_country_idx" ON "OfferCountryTerms"("country");

-- CreateIndex
CREATE UNIQUE INDEX "OfferCountryTerms_offerId_country_key" ON "OfferCountryTerms"("offerId", "country");

-- AddForeignKey
ALTER TABLE "OfferCountryTerms" ADD CONSTRAINT "OfferCountryTerms_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "ProductOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

