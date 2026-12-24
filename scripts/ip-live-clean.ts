/** Уборка живого прогона гостевого пути: временная запись и всё, что каскадом. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const r = await prisma.user.deleteMany({ where: { username: { startsWith: "ipliv_" } } });
  console.log(JSON.stringify({ removedUsers: r.count }));
  await prisma.$disconnect();
}
main();
