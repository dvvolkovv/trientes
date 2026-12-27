-- Слайс JM: покупатель выбирает, сколько сеансов подряд взять.
ALTER TABLE "ProductOffer" ADD COLUMN "sessionMaxSpan" INTEGER;
ALTER TABLE "ClassSlot" ADD COLUMN "spanCount" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ClassSlot" ADD COLUMN "baseEndsAt" TIMESTAMP(3);
ALTER TABLE "ClassSlot" ADD COLUMN "mergedIntoId" TEXT;
CREATE INDEX "ClassSlot_mergedIntoId_idx" ON "ClassSlot"("mergedIntoId");
