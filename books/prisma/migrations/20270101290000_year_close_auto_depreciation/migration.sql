-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "closingYear" INTEGER;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "autoDepreciation" BOOLEAN NOT NULL DEFAULT false;

