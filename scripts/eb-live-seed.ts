/**
 * Посев временных данных для живого прогона слайса EB (фильтры каталога: вид на входе,
 * поля шаблона, язык, цена, кэшбэк). Снимает `eb-live-clean.ts`.
 *
 *   npx tsx scripts/eb-live-seed.ts
 *
 * Своё предприятие: живые паспорта Sangita прогон только читает. Нужны разом паспорт
 * занятия с тремя видами и разными ценами, занятие другого направления с другим уровнем
 * и другим языком, и товар без видов у второго предприятия с базовой ставкой кэшбэка —
 * иначе ветку «ставка предприятия» в отборе не проверить.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "eblive";
const PASSWORD = "eb-live-pass-4412";

async function mkUser(suffix: string, name: string, hash: string) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) } });
  return { id: user.id, token };
}

async function mkCompany(ownerId: string, suffix: string, display: string, baseCashback: number | null) {
  const company = await prisma.company.create({
    data: {
      ownerUserId: ownerId,
      legalName: `${TAG} ${suffix} s.r.o.`,
      displayName: display,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона EB.",
      category: "wellness",
      timezone: "Europe/Prague",
      ...(baseCashback === null ? {} : { cashbackBasePercent: baseCashback }),
      members: { create: [{ userId: ownerId, role: "OWNER" }] },
    },
    select: { id: true },
  });
  return company.id;
}

async function main() {
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("owner", "EB live owner", hash);
  const shopOwner = await mkUser("shop", "EB live shop owner", hash);
  const studio = await mkCompany(owner.id, "studio", `${TAG} студия`, null);
  // Второе предприятие: своей ставки у предложения не будет, а базовая у магазина есть.
  const shop = await mkCompany(shopOwner.id, "shop", `${TAG} лавка`, 3);

  const yoga = await prisma.rubric.findFirstOrThrow({ where: { slug: "yoga" }, select: { id: true, children: { select: { id: true, slug: true } } } });
  const fitness = await prisma.rubric.findFirstOrThrow({ where: { slug: "fitness" }, select: { id: true } });
  const hathaStyle = yoga.children.find((c) => c.slug === "yoga-hatha")!.id;

  async function passport(opts: {
    slug: string;
    name: string;
    kind: "CLASS" | "GOODS";
    category: string;
    language: string;
    companyId: string;
    rubricId?: string;
    styleIds?: string[];
    level?: string;
  }) {
    return prisma.product.create({
      data: {
        slug: `${TAG}-${opts.slug}`,
        name: `${TAG} ${opts.name}`,
        kind: opts.kind,
        category: opts.category,
        language: opts.language,
        description: `Временный паспорт живого прогона EB: ${opts.name}.`,
        createdByCompanyId: opts.companyId,
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
        photos: [{ url: "/uploads/products/eblive-stub.jpg", label: "кадр" }],
        ...(opts.rubricId ? { rubricId: opts.rubricId } : {}),
        ...(opts.styleIds ? { rubricStyleIds: opts.styleIds } : {}),
        ...(opts.level ? { attributes: [{ key: "level", value: opts.level }] } : {}),
      },
      select: { id: true, slug: true, name: true },
    });
  }

  // Ядро занятия с тремя видами: уровень «начинающий», направление «йога», стиль «хатха».
  const hatha = await passport({
    slug: "hatha",
    name: "хатха-йога",
    kind: "CLASS",
    category: "services",
    language: "ru",
    companyId: studio,
    rubricId: yoga.id,
    styleIds: [hathaStyle],
    level: "beginner",
  });

  const views: { slug: string; format: "onsite" | "online" | "course"; label: string; kind: "CLASS" | "DIGITAL"; price: number; unit: string; cashback: number | null }[] = [
    { slug: "hatha-onsite", format: "onsite", label: "В студии", kind: "CLASS", price: 18, unit: "place", cashback: 5 },
    { slug: "hatha-online", format: "online", label: "Онлайн live", kind: "CLASS", price: 12, unit: "place", cashback: null },
    { slug: "hatha-course", format: "course", label: "Видеокурс", kind: "DIGITAL", price: 49, unit: "license", cashback: null },
  ];
  const variantIds: Record<string, string> = {};
  for (const v of views) {
    const variant = await prisma.product.create({
      data: {
        slug: `${TAG}-${v.slug}`,
        name: `${hatha.name} · ${v.label}`,
        kind: v.kind,
        category: "services",
        language: "ru",
        description: `Вид «${v.label}» временного паспорта EB.`,
        createdByCompanyId: studio,
        parentId: hatha.id,
        variantValues: [{ key: "format", value: v.format, label: v.label }],
        publishedAt: new Date(),
        publishedById: owner.id,
        publishConsentVersion: "wpp-1",
      },
      select: { id: true, slug: true },
    });
    variantIds[v.format] = variant.id;
    await prisma.productOffer.create({
      data: {
        companyId: studio,
        productId: variant.id,
        price: v.price,
        currency: "EUR",
        unit: v.unit,
        status: "ACTIVE",
        ...(v.cashback === null ? {} : { cashbackPercent: v.cashback }),
      },
    });
  }

  // Второе занятие: другое направление, другой уровень, другой язык паспорта и только
  // очный вид — на нём видно, что отбор по уровню и языку действительно сужает.
  const hiit = await passport({
    slug: "hiit",
    name: "HIIT trénink",
    kind: "CLASS",
    category: "services",
    language: "cs",
    companyId: studio,
    rubricId: fitness.id,
    level: "advanced",
  });
  const hiitOnsite = await prisma.product.create({
    data: {
      slug: `${TAG}-hiit-onsite`,
      name: `${hiit.name} · В студии`,
      kind: "CLASS",
      category: "services",
      language: "cs",
      description: "Очный вид временного паспорта EB.",
      createdByCompanyId: studio,
      parentId: hiit.id,
      variantValues: [{ key: "format", value: "onsite", label: "В студии" }],
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true },
  });
  await prisma.productOffer.create({
    data: { companyId: studio, productId: hiitOnsite.id, price: 30, currency: "EUR", unit: "place", status: "ACTIVE" },
  });

  // Товар без видов, в кронах, у магазина с базовой ставкой кэшбэка.
  const mat = await passport({
    slug: "mat",
    name: "podložka na jógu",
    kind: "GOODS",
    category: "home",
    language: "cs",
    companyId: shop,
  });
  await prisma.productOffer.create({
    data: { companyId: shop, productId: mat.id, price: 250, currency: "RUB", unit: "pcs", status: "ACTIVE" },
  });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        companies: { studio, shop },
        products: { hatha: hatha.slug, hiit: hiit.slug, mat: mat.slug },
        variants: variantIds,
        rubrics: { yoga: yoga.id, hatha: hathaStyle, fitness: fitness.id },
        tokens: { owner: owner.token, shop: shopOwner.token },
      },
      null,
      1,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
