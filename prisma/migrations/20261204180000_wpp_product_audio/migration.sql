-- CreateEnum
CREATE TYPE "ProductAudioChapter" AS ENUM ('WHAT', 'WHO', 'HOW');

-- CreateTable
CREATE TABLE "ProductAudio" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "chapter" "ProductAudioChapter" NOT NULL,
    "url" TEXT NOT NULL,
    "generated" BOOLEAN NOT NULL DEFAULT true,
    "voice" TEXT,
    "style" TEXT,
    "textHash" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en',
    "bytes" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductAudio_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductAudio_productId_chapter_key" ON "ProductAudio"("productId", "chapter");

-- CreateIndex
CREATE INDEX "ProductAudio_productId_idx" ON "ProductAudio"("productId");

-- AddForeignKey
ALTER TABLE "ProductAudio" ADD CONSTRAINT "ProductAudio_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductAudio" ADD CONSTRAINT "ProductAudio_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
