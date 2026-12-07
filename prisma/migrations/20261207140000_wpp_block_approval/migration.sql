-- Согласование блоков паспорта и закрепление версий (ТЗ WPP 13.3, слайс EE).
-- Аддитивно: ни одной существующей строки не переписывает. Паспортам до слайса
-- согласующих не приписываем — очередь появляется только назначением (решение 1 спеки).

CREATE TYPE "BlockChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'WITHDRAWN', 'SUPERSEDED');

CREATE TABLE "ProductBlockApprover" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "block" TEXT NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 1,
    "selfApprove" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3),
    "assignedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductBlockApprover_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProductBlockChange" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "block" TEXT NOT NULL,
    "patch" JSONB NOT NULL,
    "aiVerdict" TEXT,
    "status" "BlockChangeStatus" NOT NULL DEFAULT 'PENDING',
    "step" INTEGER NOT NULL DEFAULT 1,
    "decisions" JSONB NOT NULL DEFAULT '[]',
    "comment" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "versionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductBlockChange_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProductBlockVersion" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "block" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "prevHash" TEXT,
    "authorId" TEXT,
    "companyId" TEXT,
    "aiVerdict" TEXT,
    "approvals" JSONB NOT NULL DEFAULT '[]',
    "changeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductBlockVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductBlockApprover_productId_block_userId_key" ON "ProductBlockApprover"("productId", "block", "userId");
CREATE INDEX "ProductBlockApprover_userId_createdAt_idx" ON "ProductBlockApprover"("userId", "createdAt");
CREATE INDEX "ProductBlockApprover_productId_block_idx" ON "ProductBlockApprover"("productId", "block");
CREATE INDEX "ProductBlockChange_productId_status_idx" ON "ProductBlockChange"("productId", "status");
CREATE INDEX "ProductBlockChange_companyId_createdAt_idx" ON "ProductBlockChange"("companyId", "createdAt");
CREATE UNIQUE INDEX "ProductBlockVersion_productId_block_version_key" ON "ProductBlockVersion"("productId", "block", "version");
CREATE INDEX "ProductBlockVersion_productId_createdAt_idx" ON "ProductBlockVersion"("productId", "createdAt");

ALTER TABLE "ProductBlockApprover" ADD CONSTRAINT "ProductBlockApprover_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductBlockApprover" ADD CONSTRAINT "ProductBlockApprover_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductBlockApprover" ADD CONSTRAINT "ProductBlockApprover_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductBlockChange" ADD CONSTRAINT "ProductBlockChange_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductBlockChange" ADD CONSTRAINT "ProductBlockChange_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductBlockChange" ADD CONSTRAINT "ProductBlockChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductBlockChange" ADD CONSTRAINT "ProductBlockChange_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductBlockVersion" ADD CONSTRAINT "ProductBlockVersion_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductBlockVersion" ADD CONSTRAINT "ProductBlockVersion_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProductBlockVersion" ADD CONSTRAINT "ProductBlockVersion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
