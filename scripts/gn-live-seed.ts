/**
 * Посев живого прогона слайса GN (дело зовёт человека: новая заявка и вторая подпись).
 *
 * Что заводится:
 *  - **заявитель** (`gnlive_owner`) с залистованным предприятием и точкой в PENDING,
 *    у которой **ещё нет дела**: дело заводит сама подача, и на ней проверяется звонок
 *    «заявка пришла в очередь»;
 *  - **проверяющий** (`gnlive_handler`) — `points: HANDLE`: ставит первую подпись и
 *    **не должен** получить звонок о второй;
 *  - **утверждающий** (`gnlive_approver`) — `points: APPROVE`: ровно тот, кому звонок о
 *    второй подписи адресован;
 *  - **наблюдатель** (`gnlive_watcher`) — `points: VIEW`: звонка не получает ни одного,
 *    потому что звонок зовёт действовать, а ему действовать нечем.
 *
 * У всех троих сотрудников подтверждён второй фактор и заведён сеанс с отметкой кода:
 *  без неё любая страница админки уводит на экран его заведения (BA).
 *
 * Уборка — `scripts/gn-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { beginEnrollment } from "../src/lib/mfa/service";
import type { StaffLevel } from "@prisma/client";

const TAG = "gnlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId,
      expires: new Date(Date.now() + 864e5),
      createdAt: new Date(),
      mfaAt: new Date(),
    },
  });
  return token;
}

async function staff(suffix: string, name: string, level: StaffLevel) {
  const user = await prisma.user.create({
    data: { username: `${TAG}_${suffix}`, name, preferredLocale: "ru", role: "STAFF" },
  });
  await prisma.staffMember.create({
    data: {
      userId: user.id,
      title: name,
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  await prisma.staffGrant.create({
    data: { userId: user.id, queue: "points", level },
  });
  await beginEnrollment(user.id, `${user.username}@trientes.org`);
  await prisma.staffMfa.update({ where: { userId: user.id }, data: { confirmedAt: new Date() } });
  return { ...user, token: await session(user.id) };
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "GN заявитель", preferredLocale: "ru", role: "USER" },
  });
  const handler = await staff("handler", "GN проверяющий", "HANDLE");
  const approver = await staff("approver", "GN утверждающий", "APPROVE");
  const watcher = await staff("watcher", "GN наблюдатель", "VIEW");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} студия`,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });

  // Точка подана и ждёт решения, но дела у неё ещё нет: его заведёт сама подача.
  const point = await prisma.companyPoint.create({
    data: {
      companyId: company.id,
      type: "SHOP",
      name: `${TAG} точка`,
      lat: 48.2082,
      lon: 16.3738,
      countryCode: "AT",
      city: "Wien",
      street: "Stephansplatz",
      houseNumber: "1",
      status: "PENDING",
      timezone: "Europe/Vienna",
    },
    select: { id: true, name: true },
  });

  console.log(
    JSON.stringify(
      {
        ownerId: owner.id,
        handler: { id: handler.id, token: handler.token },
        approver: { id: approver.id, token: approver.token },
        watcher: { id: watcher.id, token: watcher.token },
        companyId: company.id,
        pointId: point.id,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
