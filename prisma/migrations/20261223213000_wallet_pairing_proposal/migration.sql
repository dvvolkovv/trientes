-- Починка IG: приёмник кошелька только предлагает ссылку, применяет её владелец.
-- Аддитивно, без бэкфилла: предложений до сегодня не было ни одного.
ALTER TABLE "WalletPairing" ADD COLUMN "proposedLinkId" TEXT;
ALTER TABLE "WalletPairing" ADD COLUMN "proposedAt" TIMESTAMP(3);
