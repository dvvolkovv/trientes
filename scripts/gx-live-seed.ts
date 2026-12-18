/**
 * Посев живого прогона слайса GX (админка в пять групп и «Входящие»).
 *
 * Что заводится:
 *  - **узкий сотрудник** (`gxlive_narrow`) с правами только на `points` и
 *    `pointReports`: у него в полосе групп не должно быть «Каталога» и
 *    «Управления», а во «Входящих» — чужих очередей;
 *  - **владелец платформы** (`gxlive_owner`): видит все четыре живые группы и все
 *    выданные очереди;
 *  - предприятие с точкой и четыре дела на все состояния срока: просроченное,
 *    своё (взятое узким сотрудником), с остановленными часами и обычное, плюс
 *    одно дело **чужой** очереди (`kyb`) — оно не должно попадать во «Входящие»
 *    узкому сотруднику.
 *
 * У обоих сотрудников подтверждён второй фактор и заведён сеанс с отметкой кода:
 * без неё любая страница админки уводит на экран его заведения (BA).
 *
 * Уборка — `scripts/gx-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { beginEnrollment } from "../src/lib/mfa/service";
import type { CaseSubjectType, StaffLevel } from "@prisma/client";

const TAG = "gxlive";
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

async function staff(
  suffix: string,
  name: string,
  grants: { queue: string; level: StaffLevel }[],
  owner = false,
) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      preferredLocale: "ru",
      role: owner ? "OWNER" : "STAFF",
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

async function openCase(input: {
  subjectType: CaseSubjectType;
  subjectId: string;
  title: string;
  dueInDays: number;
  assigneeId?: string;
  paused?: boolean;
  applicantUserId?: string;
}) {
  const now = Date.now();
  return prisma.complianceCase.create({
    data: {
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      title: input.title,
      status: input.paused ? "WAITING_APPLICANT" : input.assigneeId ? "IN_REVIEW" : "NEW",
      openedAt: new Date(now - 3 * DAY),
      dueAt: new Date(now + input.dueInDays * DAY),
      slaSeconds: 5 * DAY / 1000,
      clockStoppedAt: input.paused ? new Date(now - DAY) : null,
      assigneeId: input.assigneeId ?? null,
      applicantUserId: input.applicantUserId ?? null,
    },
    select: { id: true, title: true },
  });
}

async function main() {
  const applicant = await prisma.user.create({
    data: { username: `${TAG}_applicant`, name: "GX заявитель", preferredLocale: "ru", role: "USER" },
  });
  const narrow = await staff("narrow", "GX узкий", [
    { queue: "points", level: "APPROVE" },
    { queue: "pointReports", level: "VIEW" },
  ]);
  const owner = await staff("owner", "GX владелец", [], true);

  const company = await prisma.company.create({
    data: {
      ownerUserId: applicant.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} лавка`,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      members: { create: { userId: applicant.id, role: "OWNER" } },
    },
    select: { id: true },
  });

  const point = async (name: string) =>
    prisma.companyPoint.create({
      data: {
        companyId: company.id,
        type: "SHOP",
        name: `${TAG} ${name}`,
        lat: 48.2082,
        lon: 16.3738,
        countryCode: "AT",
        city: "Wien",
        street: "Stephansplatz",
        houseNumber: "1",
        status: "PENDING",
        timezone: "Europe/Vienna",
      },
      select: { id: true },
    });

  const p1 = await point("просроченная");
  const p2 = await point("моя");
  const p3 = await point("на паузе");
  const p4 = await point("обычная");

  const late = await openCase({
    subjectType: "POINT",
    subjectId: p1.id,
    title: `${TAG} точка просроченная`,
    dueInDays: -2,
    applicantUserId: applicant.id,
  });
  const mine = await openCase({
    subjectType: "POINT",
    subjectId: p2.id,
    title: `${TAG} точка моя`,
    dueInDays: 1,
    assigneeId: narrow.id,
    applicantUserId: applicant.id,
  });
  const paused = await openCase({
    subjectType: "POINT",
    subjectId: p3.id,
    title: `${TAG} точка на паузе`,
    dueInDays: -5,
    paused: true,
    applicantUserId: applicant.id,
  });
  const plain = await openCase({
    subjectType: "POINT",
    subjectId: p4.id,
    title: `${TAG} точка обычная`,
    dueInDays: 4,
    applicantUserId: applicant.id,
  });
  // Чужая очередь: узкому сотруднику её дело видеть нельзя ни строкой, ни числом.
  const foreign = await openCase({
    subjectType: "KYB",
    subjectId: company.id,
    title: `${TAG} KYB чужой очереди`,
    dueInDays: 2,
    applicantUserId: applicant.id,
  });

  // Непрочитанное от заявителя: значок 🔔 в строке дела.
  await prisma.caseMessage.create({
    data: {
      caseId: late.id,
      side: "APPLICANT",
      authorId: applicant.id,
      body: "Добрый день, когда ждать решения?",
    },
  });

  console.log(
    JSON.stringify(
      {
        applicantId: applicant.id,
        narrow: { id: narrow.id, token: narrow.token },
        owner: { id: owner.id, token: owner.token },
        companyId: company.id,
        cases: { late: late.id, mine: mine.id, paused: paused.id, plain: plain.id, foreign: foreign.id },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
