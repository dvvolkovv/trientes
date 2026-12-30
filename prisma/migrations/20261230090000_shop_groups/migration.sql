-- CreateEnum
CREATE TYPE "ShopGroupKind" AS ENUM ('MANUAL', 'RULE');

-- CreateTable
CREATE TABLE "ShopGroup" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ShopGroupKind" NOT NULL,
    "rule" JSONB,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopGroupItem" (
    "groupId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopGroupItem_pkey" PRIMARY KEY ("groupId","productId")
);

-- CreateIndex
CREATE INDEX "ShopGroup_companyId_sortOrder_idx" ON "ShopGroup"("companyId", "sortOrder");

-- CreateIndex
CREATE INDEX "ShopGroupItem_productId_idx" ON "ShopGroupItem"("productId");

-- AddForeignKey
ALTER TABLE "ShopGroup" ADD CONSTRAINT "ShopGroup_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopGroupItem" ADD CONSTRAINT "ShopGroupItem_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ShopGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopGroupItem" ADD CONSTRAINT "ShopGroupItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

