-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminAction" ADD VALUE 'DISCONTINUE_PRODUCT';
ALTER TYPE "AdminAction" ADD VALUE 'UNDISCONTINUE_PRODUCT';
ALTER TYPE "AdminAction" ADD VALUE 'REPLACE_PRODUCT';
ALTER TYPE "AdminAction" ADD VALUE 'DECLARE_PRODUCT_RECALL';
ALTER TYPE "AdminAction" ADD VALUE 'LIFT_PRODUCT_RECALL';

