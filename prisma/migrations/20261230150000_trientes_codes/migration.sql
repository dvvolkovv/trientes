-- AlterTable
ALTER TABLE "MiniPassport" ADD COLUMN     "trientesNo" SERIAL NOT NULL;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "trientesNo" SERIAL NOT NULL;

-- AlterTable
ALTER TABLE "Rubric" ADD COLUMN     "tccCode" TEXT;

-- CreateTable
CREATE TABLE "TccCounter" (
    "key" TEXT NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TccCounter_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "MiniPassport_trientesNo_key" ON "MiniPassport"("trientesNo");

-- CreateIndex
CREATE UNIQUE INDEX "Product_trientesNo_key" ON "Product"("trientesNo");

-- CreateIndex
CREATE UNIQUE INDEX "Rubric_tccCode_key" ON "Rubric"("tccCode");

