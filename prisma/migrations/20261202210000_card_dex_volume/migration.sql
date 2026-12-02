-- Слайс CX: объём монеты на нашем обмене по каждой её паре.
CREATE TABLE "CoinCardDexVolume" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "pair" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "counter" TEXT NOT NULL,
    "via" TEXT,
    "coinVolume" DOUBLE PRECISION NOT NULL,
    "volumeUsd" DOUBLE PRECISION,
    "readAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoinCardDexVolume_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CoinCardDexVolume_cardId_pair_key" ON "CoinCardDexVolume"("cardId", "pair");
CREATE INDEX "CoinCardDexVolume_cardId_idx" ON "CoinCardDexVolume"("cardId");

ALTER TABLE "CoinCardDexVolume" ADD CONSTRAINT "CoinCardDexVolume_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "CoinCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;
