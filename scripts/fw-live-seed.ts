/**
 * Посев живого прогона слайса FW: предприятия в двух странах с товарами и услугами,
 * чтобы было видно, как ступени и страна отбирают. Убирается `fw-live-clean.ts`.
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "fwlive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "FW live owner", role: "USER" },
  });
  const at = await prisma.company.create({
    data: {
      ownerUserId: owner.id, displayName: "FW live Вена", legalName: "FW live GmbH",
      status: "APPROVED", country: "Austria", countryCode: "AT", city: "Вена",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const cz = await prisma.company.create({
    data: {
      ownerUserId: owner.id, displayName: "FW live Прага", legalName: "FW live s.r.o.",
      status: "APPROVED", country: "Czechia", countryCode: "CZ", city: "Прага",
    },
  });
  await prisma.companyPoint.createMany({
    data: [
      { companyId: at.id, name: "FW live точка Вена", type: "SHOP", status: "APPROVED", lat: 48.2082, lon: 16.3738, city: "Вена", countryCode: "AT", address: "Wien" },
      { companyId: cz.id, name: "FW live точка Прага", type: "SHOP", status: "APPROVED", lat: 50.0755, lon: 14.4378, city: "Прага", countryCode: "CZ", address: "Praha" },
    ],
  });

  const yoga = await prisma.rubric.findFirst({ where: { slug: "yoga" } });
  const massage = await prisma.rubric.findFirst({ where: { slug: "massage" } });

  const mk = async (opts: {
    name: string; kind: "GOODS" | "CLASS" | "SERVICE" | "DIGITAL"; category: string;
    rubricId?: string | null; companyId: string; price: number; currency: string; countries: string[]; unit: string;
  }) => {
    const p = await prisma.product.create({
      data: {
        slug: `${TAG}-${opts.name.toLowerCase().replace(/[^a-zа-я0-9]+/gi, "-")}`,
        name: opts.name, kind: opts.kind, category: opts.category, language: "ru",
        description: `${opts.name} — позиция для живого прогона слайса FW. Описание длиной больше ста двадцати знаков, чтобы паспорт честно брал второй уровень полноты.`,
        photos: [{ url: "/uploads/products/x/none.jpg" }],
        rubricId: opts.rubricId ?? null,
        createdByCompanyId: opts.companyId, publishedAt: new Date(), publishConsentVersion: "wpp-1",
      },
    });
    await prisma.productOffer.create({
      data: {
        companyId: opts.companyId, productId: p.id, price: opts.price, currency: opts.currency,
        unit: opts.unit, sellCountries: opts.countries, sellChannels: ["offline"],
      },
    });
    return p;
  };

  await mk({ name: "FW чай зелёный", kind: "GOODS", category: "food", companyId: at.id, price: 9, currency: "EUR", countries: ["AT", "DE"], unit: "pcs" });
  await mk({ name: "FW кофе зерно", kind: "GOODS", category: "food", companyId: at.id, price: 12, currency: "EUR", countries: ["AT"], unit: "pcs" });
  await mk({ name: "FW наушники", kind: "GOODS", category: "electronics", companyId: cz.id, price: 2400, currency: "CZK", countries: ["CZ"], unit: "pcs" });
  await mk({ name: "FW хатха-йога", kind: "CLASS", category: "services", rubricId: yoga?.id ?? null, companyId: at.id, price: 18, currency: "EUR", countries: ["AT"], unit: "place" });
  await mk({ name: "FW массаж спины", kind: "SERVICE", category: "health", rubricId: massage?.id ?? null, companyId: cz.id, price: 900, currency: "CZK", countries: ["CZ"], unit: "service" });

  console.log("seeded:", { owner: owner.username, at: at.id, cz: cz.id });
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
