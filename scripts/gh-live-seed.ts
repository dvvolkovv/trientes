/**
 * Посев живого прогона слайса GH (общий поток уведомлений).
 *
 * Заводит человека с предприятием: по ним проверяются метка источника, метка
 * предприятия, тихие часы, дневной предел и значок непрочитанного.
 * Уборка — `scripts/gh-live-clean.ts`.
 */
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "ghlive";

async function main() {
  const pass = await hashPassword("gh-live-pass-2026");
  const person = await prisma.user.create({
    data: {
      username: `${TAG}_person`,
      email: `${TAG}_person@example.invalid`,
      firstName: "Пётр",
      lastName: "Уведомкин",
      passwordHash: pass,
      preferredLocale: "ru",
      emailVerified: new Date(),
      notifyTelegram: false,
      notifyEmail: true,
    },
    select: { id: true, username: true },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: person.id,
      legalName: `${TAG} студия s.r.o.`,
      displayName: `${TAG} студия`,
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      members: { create: { userId: person.id, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });

  const session = await prisma.session.create({
    data: {
      userId: person.id,
      sessionToken: `${TAG}-session-${Math.random().toString(36).slice(2)}`,
      expires: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
    select: { sessionToken: true },
  });

  console.log(JSON.stringify({ personId: person.id, username: person.username, companyId: company.id, session: session.sessionToken }, null, 2));
}

main().finally(() => prisma.$disconnect());
