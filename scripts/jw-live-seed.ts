/** Посев живого прогона слайса JW: владелец платформы со вторым фактором и сеансом. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function main() {
  const u = await prisma.user.create({ data: { username: "jwlive_owner", name: "JW Владелец", role: "OWNER", preferredLocale: "ru" } });
  await prisma.staffMfa.create({ data: { userId: u.id, secretEnc: "x:x:x", confirmedAt: new Date() } });
  const token = randomBytes(24).toString("hex");
  const now = new Date();
  await prisma.session.create({ data: { sessionToken: token, userId: u.id, expires: new Date(now.getTime() + 864e5), createdAt: now, mfaAt: now } });
  console.log(token);
}
main().finally(() => prisma.$disconnect());
