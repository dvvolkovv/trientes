/**
 * Посев живого прогона слайса GY (очередь «Поддержка»).
 *
 * Заводится:
 *  - **человек** (`gylive_person`) с сеансом и предприятием: он пишет в поддержку, в том
 *    числе «про свой магазин»;
 *  - **сотрудник поддержки** (`gylive_support`) с правом `support: APPROVE` и только
 *    `VIEW` на остальное: он обязан увидеть одну плитку и закрыть обращение **сам**,
 *    без второй подписи;
 *  - **чужой сотрудник** (`gylive_other`) без права на поддержку: очередь и дело должны
 *    отдать ему 404.
 *
 * У сотрудников подтверждён второй фактор и заведён сеанс с отметкой кода: без неё
 * любая страница админки уводит на экран его заведения (BA).
 *
 * Уборка — `scripts/gy-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { beginEnrollment } from "../src/lib/mfa/service";
import type { StaffLevel } from "@prisma/client";

const TAG = "gylive";
const DAY = 864e5;

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId,
      expires: new Date(Date.now() + DAY),
      createdAt: new Date(),
      mfaAt: new Date(),
    },
  });
  return token;
}

async function staff(suffix: string, name: string, grants: { queue: string; level: StaffLevel }[]) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      preferredLocale: "ru",
      role: "STAFF",
    },
  });
  await prisma.staffMember.create({
    data: { userId: user.id, title: name, accessReviewAt: new Date(Date.now() + 180 * DAY) },
  });
  for (const g of grants) {
    await prisma.staffGrant.create({ data: { userId: user.id, queue: g.queue, level: g.level } });
  }
  await beginEnrollment(user.id, `${user.username}@trientes.org`);
  await prisma.staffMfa.update({ where: { userId: user.id }, data: { confirmedAt: new Date() } });
  return { ...user, token: await session(user.id) };
}

async function main() {
  const person = await prisma.user.create({
    data: {
      username: `${TAG}_person`,
      name: "GY человек",
      preferredLocale: "ru",
      role: "USER",
      notifyEmail: false,
      notifyTelegram: false,
    },
  });
  const personToken = await session(person.id);

  const company = await prisma.company.create({
    data: {
      ownerUserId: person.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} лавка`,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      members: { create: { userId: person.id, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });

  // Поддержка: своя очередь целиком, остальное только смотреть (шаблон `support`).
  const support = await staff("support", "GY поддержка", [
    { queue: "support", level: "APPROVE" },
    { queue: "points", level: "VIEW" },
  ]);
  // Чужой сотрудник: поддержки у него нет вовсе.
  const other = await staff("other", "GY чужой", [{ queue: "points", level: "APPROVE" }]);

  console.log(
    JSON.stringify(
      {
        person: { id: person.id, username: person.username, token: personToken },
        company,
        support: { id: support.id, username: support.username, token: support.token },
        other: { id: other.id, username: other.username, token: other.token },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
