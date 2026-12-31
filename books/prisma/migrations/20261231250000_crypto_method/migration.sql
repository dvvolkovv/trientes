-- CreateEnum
CREATE TYPE "CryptoCostMethod" AS ENUM ('FIFO', 'AVERAGE');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "cryptoMethod" "CryptoCostMethod" NOT NULL DEFAULT 'FIFO';

