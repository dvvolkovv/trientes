-- Оборот монеты в её собственной сети, кусками по прогонам (слайс FR).
-- Узел хранит события около ста минут, поэтому сутки собираются слушанием.
CREATE TABLE "ChainTurnoverSlice" (
    "id" TEXT NOT NULL,
    "chainKey" TEXT NOT NULL,
    "fromBlock" INTEGER NOT NULL,
    "toBlock" INTEGER NOT NULL,
    "blocks" INTEGER NOT NULL,
    "transfers" INTEGER NOT NULL,
    "coinVolume" DECIMAL(40,12) NOT NULL,
    "missed" INTEGER NOT NULL DEFAULT 0,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChainTurnoverSlice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ChainTurnoverSlice_chainKey_toBlock_key" ON "ChainTurnoverSlice"("chainKey", "toBlock");
CREATE INDEX "ChainTurnoverSlice_chainKey_at_idx" ON "ChainTurnoverSlice"("chainKey", "at");
