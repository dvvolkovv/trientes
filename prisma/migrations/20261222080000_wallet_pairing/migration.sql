-- Слайс ID: сопряжение кошелька по QR. Аддитивно, без бэкфилла.
CREATE TABLE "WalletPairing" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "companyId" TEXT,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "linkId" TEXT,
    "outcome" TEXT,

    CONSTRAINT "WalletPairing_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WalletPairing_code_key" ON "WalletPairing"("code");
CREATE INDEX "WalletPairing_userId_usedAt_idx" ON "WalletPairing"("userId", "usedAt");
CREATE INDEX "WalletPairing_expiresAt_idx" ON "WalletPairing"("expiresAt");

ALTER TABLE "WalletPairing" ADD CONSTRAINT "WalletPairing_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WalletPairing" ADD CONSTRAINT "WalletPairing_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
