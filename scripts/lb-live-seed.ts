/** Посев живого прогона LB: консультант (EDITOR в двух чужих предприятиях), два подключённых к Books предприятия. Уборка — lb-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";
import { connectCompanyToBooks } from "../src/lib/books/connect";

async function user(username: string, name: string) {
  const u = await prisma.user.create({ data: { username, name, preferredLocale: "ru", role: "USER" } });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { userId: u.id, sessionToken: token, expires: new Date(Date.now() + 864e5) } });
  return { u, token };
}

async function main() {
  const owner = await user("lblive_owner", "LB владелец");
  const adv = await user("lblive_adv", "LB консультант");
  const ids: string[] = [];
  for (const name of ["lblive лавка", "lblive кафе"]) {
    const co = await prisma.company.create({
      data: {
        displayName: name, legalName: `${name} GmbH`, ownerUserId: owner.u.id, status: "APPROVED",
        country: "Austria", countryCode: "AT", city: "Wien", accountingCurrency: "EUR", activities: ["goods"],
        createdAt: new Date("2026-10-05T10:00:00Z"),
        members: { create: [{ userId: owner.u.id, role: "OWNER" }, { userId: adv.u.id, role: "EDITOR" }] },
      },
    });
    const r = await connectCompanyToBooks(co.id, "ru");
    ids.push(co.id);
    console.error(name, JSON.stringify(r));
  }
  console.log(JSON.stringify({ companies: ids, owner: owner.token, adv: adv.token }));
}
main().finally(() => prisma.$disconnect());
