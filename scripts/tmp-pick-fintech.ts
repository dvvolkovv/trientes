import { config } from "dotenv";
config();
import { prisma } from "@/lib/prisma";
async function main() {
  const rows = await prisma.fintechCompany.findMany({
    where: { status: "APPROVED", ownerUserId: null },
    select: { slug: true, displayName: true, website: true },
    take: 3,
  });
  console.log(rows);
  await prisma.$disconnect();
}
main();
