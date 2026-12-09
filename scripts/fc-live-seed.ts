/**
 * Посев живого прогона слайса FC (доказательство прав на бренд; ТЗ WPP 13А.3).
 *
 * Что заводится:
 *  - **набравший паспорта** (`fclive_maker`) с залистованным предприятием: это он завёл
 *    три паспорта с сайтом бренда — два опубликованных бесхозных, один опубликованный с
 *    хозяином (на нём видно `owned` в целях) и один черновик (в цели попасть не должен);
 *  - **представитель бренда** (`fclive_brand`) с залистованным предприятием: он принимает
 *    приглашение по доказанному домену и подаёт заявку производителя;
 *  - **посторонний** (`fclive_outsider`) без предприятия вовсе: на нём видно, что ссылка
 *    честно говорит «паспорт достаётся предприятию»;
 *  - **два проверяющих** с правом только на очереди `domainClaims` и `products`, у обоих
 *    `mfaAt` в сеансе: сотруднику обязателен второй фактор (BA), иначе прогон упирается в
 *    экран его заведения.
 *
 * Сайт бренда у паспортов — `https://trientes.org`: письмо прогона приходит с нашего же
 * ящика `listing@`, и доказанным домен выходит `trientes.org`. Живых объектов с этим
 * доменом в базе нет (проверено запросом до посева), поэтому чужих целей заявка не
 * соберёт. Уборка — `scripts/fc-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { beginEnrollment } from "../src/lib/mfa/service";

const TAG = "fclive";
const BRAND_SITE = "https://trientes.org";

async function session(userId: string, mfa = false) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId,
      expires: new Date(Date.now() + 864e5),
      createdAt: new Date(),
      mfaAt: mfa ? new Date() : null,
    },
  });
  return token;
}

async function company(ownerId: string, suffix: string, display: string) {
  return prisma.company.create({
    data: {
      ownerUserId: ownerId,
      legalName: `${TAG} ${suffix} GmbH`,
      displayName: display,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      members: { create: { userId: ownerId, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });
}

async function passport(input: {
  slug: string;
  name: string;
  creatorCompanyId: string;
  creatorUserId: string;
  ownerCompanyId?: string | null;
  draft?: boolean;
}) {
  return prisma.product.create({
    data: {
      slug: input.slug,
      name: input.name,
      brand: `${TAG} Brand`,
      brandWebsite: BRAND_SITE,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Паспорт набран ради живого прогона доказательства прав на бренд и будет убран вместе с записями прогона.",
      photos: [{ url: `/uploads/products/${input.creatorCompanyId}/${input.slug}.jpg` }] as never,
      createdByCompanyId: input.creatorCompanyId,
      ownerCompanyId: input.ownerCompanyId ?? null,
      publishedAt: input.draft ? null : new Date(),
      publishedById: input.draft ? null : input.creatorUserId,
      publishConsentVersion: input.draft ? null : "wpp-1",
    },
    select: { id: true, slug: true, name: true },
  });
}

async function main() {
  const maker = await prisma.user.create({
    data: { username: `${TAG}_maker`, name: "FC набравший паспорта", preferredLocale: "ru", role: "USER" },
  });
  const brand = await prisma.user.create({
    data: { username: `${TAG}_brand`, name: "FC представитель бренда", preferredLocale: "ru", role: "USER" },
  });
  const outsider = await prisma.user.create({
    data: { username: `${TAG}_outsider`, name: "FC посторонний", preferredLocale: "ru", role: "USER" },
  });
  const staffA = await prisma.user.create({
    data: { username: `${TAG}_staff_a`, name: "FC проверяющий A", preferredLocale: "ru", role: "STAFF" },
  });
  const staffB = await prisma.user.create({
    data: { username: `${TAG}_staff_b`, name: "FC проверяющий B", preferredLocale: "ru", role: "STAFF" },
  });

  for (const staff of [staffA, staffB]) {
    await prisma.staffMember.create({
      data: {
        userId: staff.id,
        title: "FC live",
        duties: "прогон слайса FC",
        accessReviewAt: new Date(Date.now() + 180 * 864e5),
      },
    });
    // Второй фактор сотруднику обязателен (BA): заведён и подтверждён штампом,
    // иначе прогон упирается в экран его заведения, а не в проверяемое.
    await beginEnrollment(staff.id, `${staff.username}@trientes.org`);
    await prisma.staffMfa.update({ where: { userId: staff.id }, data: { confirmedAt: new Date() } });
    for (const queue of ["domainClaims", "products"] as const) {
      await prisma.staffGrant.create({ data: { userId: staff.id, queue, level: "APPROVE" } });
    }
  }

  const makerCo = await company(maker.id, "maker", `${TAG} набравший`);
  const brandCo = await company(brand.id, "brand", `${TAG} бренд`);
  const otherCo = await company(maker.id, "other", `${TAG} чужой хозяин`);

  const free = await passport({
    slug: `${TAG}-tea`,
    name: `${TAG} чай`,
    creatorCompanyId: makerCo.id,
    creatorUserId: maker.id,
  });
  const second = await passport({
    slug: `${TAG}-coffee`,
    name: `${TAG} кофе`,
    creatorCompanyId: makerCo.id,
    creatorUserId: maker.id,
  });
  const owned = await passport({
    slug: `${TAG}-jam`,
    name: `${TAG} варенье`,
    creatorCompanyId: makerCo.id,
    creatorUserId: maker.id,
    ownerCompanyId: otherCo.id,
  });
  const draft = await passport({
    slug: `${TAG}-draft`,
    name: `${TAG} черновик`,
    creatorCompanyId: makerCo.id,
    creatorUserId: maker.id,
    draft: true,
  });

  const tokens = {
    maker: await session(maker.id),
    brand: await session(brand.id),
    outsider: await session(outsider.id),
    staffA: await session(staffA.id, true),
    staffB: await session(staffB.id, true),
  };

  console.log(
    JSON.stringify(
      {
        users: { maker: maker.id, brand: brand.id, outsider: outsider.id, staffA: staffA.id, staffB: staffB.id },
        companies: { maker: makerCo.id, brand: brandCo.id, other: otherCo.id },
        products: { free: free.slug, second: second.slug, owned: owned.slug, draft: draft.slug },
        productIds: { free: free.id, second: second.id, owned: owned.id, draft: draft.id },
        tokens,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
