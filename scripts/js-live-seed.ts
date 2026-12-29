/** Посев живого прогона слайса JS (предложение ветки дерева и очередь модератора). */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function sess(userId: string, mfa = false) {
  const token = randomBytes(24).toString("hex");
  const now = new Date();
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(now.getTime() + 7 * 864e5), createdAt: now, ...(mfa ? { mfaAt: now } : {}) },
  });
  return token;
}

async function main() {
  const mod = await prisma.user.create({ data: { username: "jslive_mod", name: "JS Модератор", role: "OWNER", preferredLocale: "ru" } });
  // Сотруднику калитка админки спрашивает заведённый второй фактор (BA).
  await prisma.staffMfa.create({ data: { userId: mod.id, secretEnc: "x:x:x", confirmedAt: new Date() } });
  const out: Record<string, string> = { mod: await sess(mod.id, true) };
  for (const n of [1, 2]) {
    const u = await prisma.user.create({ data: { username: `jslive_shop${n}`, name: `JS Продавец ${n}`, preferredLocale: "ru" } });
    const c = await prisma.company.create({
      data: {
        ownerUserId: u.id, legalName: `JS Shop ${n} s.r.o.`, displayName: `jslive лавка ${n}`,
        status: "APPROVED", countryCode: "AT", city: "Wien", activities: ["goods"],
        members: { create: [{ userId: u.id, role: "OWNER" }] },
      },
    });
    const p = await prisma.product.create({
      data: {
        slug: `jslive-${randomBytes(4).toString("hex")}`, name: `jslive мёд с чесноком ${n}`, kind: "GOODS", category: "food",
        language: "ru", createdByCompanyId: c.id, description: "Пробный товар",
      },
    });
    out[`shop${n}`] = await sess(u.id);
    out[`company${n}`] = c.id;
    out[`product${n}`] = p.id;
  }
  console.log(JSON.stringify(out));
}

main().finally(() => prisma.$disconnect());
