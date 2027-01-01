-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "requisitesFromSource" TEXT[] DEFAULT ARRAY[]::TEXT[];

