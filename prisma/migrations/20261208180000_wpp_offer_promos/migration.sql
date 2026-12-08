-- Акция продавца по предложению (ТЗ WPP 25.1), слайс EU. Аддитивно: ни одной строки не
-- переписываем. Бэкфилла нет — уценок до слайса не было, и объявить прежние цены
-- акционными задним числом значило бы придумать факт (прецеденты AR, DR, DV, EI).
CREATE TABLE "OfferPromo" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "discountPercent" DECIMAL(5,2),
    "cashbackPercent" DECIMAL(5,2),
    "bulkDeal" BOOLEAN NOT NULL DEFAULT false,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "warehouseId" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "stoppedAt" TIMESTAMP(3),
    "stoppedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfferPromo_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OfferPromo_offerId_endsAt_idx" ON "OfferPromo"("offerId", "endsAt");
CREATE INDEX "OfferPromo_companyId_endsAt_idx" ON "OfferPromo"("companyId", "endsAt");
CREATE INDEX "OfferPromo_productId_endsAt_idx" ON "OfferPromo"("productId", "endsAt");

ALTER TABLE "OfferPromo" ADD CONSTRAINT "OfferPromo_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "ProductOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfferPromo" ADD CONSTRAINT "OfferPromo_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfferPromo" ADD CONSTRAINT "OfferPromo_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OfferPromo" ADD CONSTRAINT "OfferPromo_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfferPromo" ADD CONSTRAINT "OfferPromo_stoppedById_fkey" FOREIGN KEY ("stoppedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfferPromo" ADD CONSTRAINT "OfferPromo_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
