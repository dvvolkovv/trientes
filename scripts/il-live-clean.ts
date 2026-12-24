import { prisma } from "@/lib/prisma";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { avatarRoot } from "@/lib/avatar";

async function main() {
  const users = await prisma.user.findMany({ where: { username: { startsWith: "illive_" } }, select: { id: true } });
  for (const u of users) await rm(join(avatarRoot(), u.id), { recursive: true, force: true });
  const r = await prisma.user.deleteMany({ where: { username: { startsWith: "illive_" } } });
  console.log("removed", r.count);
}
main().finally(() => prisma.$disconnect());
