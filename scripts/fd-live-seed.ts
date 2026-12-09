/**
 * Посев живого прогона слайса FD (подтверждения экспертов и уровень L4; ТЗ WPP 5, 6).
 *
 * Что заводится:
 *  - **продавец-стюард** (`fdlive_seller`) с залистованным предприятием и двумя
 *    опубликованными паспортами: один полный (взят L3, то есть L4 упирается ровно в
 *    подтверждение) и один неполный — на нём видно, что L4 не берётся, пока не взяты
 *    предыдущие ступени;
 *  - **владелец лаборатории** (`fdlive_lab`) с залистованным предприятием, прошедшим KYB:
 *    признак эксперта ему **не выдан** — его выдаёт владелец платформы живым нажатием,
 *    это и есть проверяемое;
 *  - **сотрудник лаборатории** (`fdlive_lab_staff`) с ролью `EDITOR` и всеми правами
 *    роли: на нём видно, что подписывает только владелец (пятнадцатого раздела прав мы
 *    не заводим);
 *  - **сосед-продавец** (`fdlive_rival`) с предложением к тому же паспорту и признаком
 *    эксперта: на нём видно конфликт интересов `self_seller`;
 *  - **владелец платформы** (`fdlive_owner`) с ролью `OWNER` и подтверждённым вторым
 *    фактором: признак эксперта выдаёт он, а сотруднику обязателен второй фактор (BA).
 *
 * Уборка — `scripts/fd-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { beginEnrollment } from "../src/lib/mfa/service";
import { ALL_EDIT } from "../src/lib/company-team/permissions";

const TAG = "fdlive";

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

async function company(input: {
  ownerId: string;
  suffix: string;
  display: string;
  kyb?: boolean;
}) {
  return prisma.company.create({
    data: {
      ownerUserId: input.ownerId,
      legalName: `${TAG} ${input.suffix} GmbH`,
      displayName: input.display,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      kybStatus: input.kyb ? "APPROVED" : "NONE",
      kybReviewedAt: input.kyb ? new Date() : null,
      members: { create: { userId: input.ownerId, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });
}

async function main() {
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "FD продавец", preferredLocale: "ru", role: "USER" },
  });
  const lab = await prisma.user.create({
    data: { username: `${TAG}_lab`, name: "FD лаборатория", preferredLocale: "ru", role: "USER" },
  });
  const labStaff = await prisma.user.create({
    data: { username: `${TAG}_lab_staff`, name: "FD сотрудник лаборатории", preferredLocale: "ru", role: "USER" },
  });
  const rival = await prisma.user.create({
    data: { username: `${TAG}_rival`, name: "FD сосед", preferredLocale: "ru", role: "USER" },
  });
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "FD владелец платформы", preferredLocale: "ru", role: "OWNER" },
  });

  // Второй фактор владельцу платформы: без него любая страница админки уводит на экран
  // его заведения (BA).
  await beginEnrollment(owner.id, `${owner.username}@trientes.org`);
  await prisma.staffMfa.update({ where: { userId: owner.id }, data: { confirmedAt: new Date() } });

  const sellerCo = await company({ ownerId: seller.id, suffix: "shop", display: `${TAG} лавка` });
  // Лаборатория: KYB пройден, признака эксперта **нет** — его выдаёт владелец платформы.
  const labCo = await company({ ownerId: lab.id, suffix: "lab", display: `${TAG} лаборатория`, kyb: true });
  const rivalCo = await company({ ownerId: rival.id, suffix: "rival", display: `${TAG} сосед`, kyb: true });

  // Сотрудник лаборатории со всеми правами роли: подпись ему всё равно не положена.
  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: labCo.id,
      name: "FD всё, кроме подписи",
      permissions: ALL_EDIT as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: labCo.id, userId: labStaff.id, role: "EDITOR", roleId: role.id },
  });

  // Сосед — тоже эксперт, но он продаёт этот же товар: на нём видно `self_seller`.
  await prisma.company.update({
    where: { id: rivalCo.id },
    data: { expertKind: "LAB", expertScope: "FD прогон", expertSince: new Date(), expertGrantedById: owner.id },
  });

  // Полный паспорт: взят L3, то есть L4 упирается ровно в подтверждение эксперта.
  const full = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай зелёный`,
      brand: `${TAG} Brand`,
      kind: "GOODS",
      category: "other",
      language: "ru",
      description:
        "Паспорт набран ради живого прогона подтверждений экспертов: он взял третий уровень, и четвёртый упирается ровно в подпись лаборатории.",
      usage: "Хранить в сухом месте, заваривать водой 80 °C.",
      manufacturerName: `${TAG} Manufaktur`,
      attributes: [
        { key: "model", value: "T-1" },
        { key: "weight", value: "250", unit: "g" },
      ] as never,
      photos: [{ url: `/uploads/products/${sellerCo.id}/${TAG}-tea.jpg` }] as never,
      documents: [{ url: `/uploads/products/${sellerCo.id}/${TAG}-decl.pdf`, label: "Декларация" }] as never,
      createdByCompanyId: sellerCo.id,
      ownerCompanyId: sellerCo.id,
      publishedAt: new Date(),
      publishedById: seller.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true, name: true },
  });

  // Неполный паспорт: на нём видно, что L4 не берётся без предыдущих ступеней.
  const thin = await prisma.product.create({
    data: {
      slug: `${TAG}-cup`,
      name: `${TAG} кружка`,
      description: "",
      kind: "GOODS",
      category: "other",
      language: "ru",
      photos: [{ url: `/uploads/products/${sellerCo.id}/${TAG}-cup.jpg` }] as never,
      createdByCompanyId: sellerCo.id,
      ownerCompanyId: sellerCo.id,
      publishedAt: new Date(),
      publishedById: seller.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true, name: true },
  });

  // Предложение соседа к полному паспорту — основание конфликта `self_seller`.
  await prisma.productOffer.create({
    data: {
      companyId: rivalCo.id,
      productId: full.id,
      price: "9.9",
      currency: "EUR",
      unit: "pcs",
      stockVisibility: "BANDS",
      priceMode: "FIXED",
    },
  });

  const tokens = {
    seller: await session(seller.id),
    lab: await session(lab.id),
    labStaff: await session(labStaff.id),
    rival: await session(rival.id),
    owner: await session(owner.id, true),
  };

  console.log(
    JSON.stringify(
      {
        companies: { seller: sellerCo.id, lab: labCo.id, rival: rivalCo.id },
        products: { full: full.slug, thin: thin.slug, fullId: full.id, thinId: thin.id },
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
