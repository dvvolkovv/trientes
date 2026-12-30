import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
// Живой прогон слайса JT: владелец и кладовщик без права на позиции, лавка с тремя
// позициями — чай из Китая в ветке «Чай», кружка из Китая, лампа из Австрии.
async function main() {
  const mkUser = async (username: string) => {
    const u = await prisma.user.create({ data: { username, name: username, preferredLocale: "ru" } });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({ data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 864e5) } });
    return { u, token };
  };
  const owner = await mkUser("jtlive_owner");
  const keeper = await mkUser("jtlive_keeper");
  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.u.id, legalName: "JT Shop s.r.o.", displayName: "jtlive лавка",
      status: "APPROVED", countryCode: "CZ", city: "Praha",
      members: { create: [{ userId: owner.u.id, role: "OWNER" }, { userId: keeper.u.id, role: "VIEWER" }] },
    },
  });
  const tea = await prisma.rubric.findFirst({ where: { slug: "tea", branch: "GOODS" }, select: { id: true } });
  const mk = async (name: string, category: string, originCountry: string, price: string) => {
    const p = await prisma.product.create({
      data: {
        slug: `jtlive-${randomBytes(4).toString("hex")}`, name, kind: "GOODS", category, language: "ru", originCountry,
        rubricId: category === "food" ? (tea?.id ?? null) : null,
        createdByCompanyId: shop.id, description: "Пробный товар", publishedAt: new Date(), publishConsentVersion: "wpp-1",
      },
    });
    await prisma.productOffer.create({ data: { companyId: shop.id, productId: p.id, price, currency: "EUR", unit: "pcs", status: "ACTIVE", sellChannels: ["ONLINE"] } });
    return p.id;
  };
  const ids = [await mk("jtlive чай улун", "food", "CN", "12"), await mk("jtlive кружка", "home", "CN", "18"), await mk("jtlive лампа", "home", "AT", "45")];
  console.log(JSON.stringify({ owner: owner.token, keeper: keeper.token, company: shop.id, ids, rubric: tea?.id ?? null }));
}
main().finally(() => prisma.$disconnect());
