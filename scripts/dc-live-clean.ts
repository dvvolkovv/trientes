/** Уборка живого прогона DC: записи и их профили уходят каскадом. */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const res = await prisma.user.deleteMany({ where: { username: { startsWith: "dclive_" } } });
  console.log(JSON.stringify({ usersDeleted: res.count }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
