-- CreateEnum
CREATE TYPE "PanelRole" AS ENUM ('VIEW', 'EDIT');

-- AlterEnum
ALTER TYPE "ActorKind" ADD VALUE 'PANEL_USER';

-- CreateTable
CREATE TABLE "PanelLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "userRef" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "role" "PanelRole" NOT NULL,
    "locale" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PanelLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PanelSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "userRef" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "role" "PanelRole" NOT NULL,
    "locale" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PanelSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PanelLink_hash_key" ON "PanelLink"("hash");

-- CreateIndex
CREATE INDEX "PanelLink_tenantId_createdAt_idx" ON "PanelLink"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PanelSession_hash_key" ON "PanelSession"("hash");

-- CreateIndex
CREATE INDEX "PanelSession_tenantId_createdAt_idx" ON "PanelSession"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "PanelLink" ADD CONSTRAINT "PanelLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PanelSession" ADD CONSTRAINT "PanelSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

