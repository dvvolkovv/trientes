/**
 * Посев живого прогона слайса FZ — оплата записи на занятие.
 *
 * Два предприятия: одно **без** приёма платежей (путь «наличные на входе»), другое — с
 * живой строкой `CompanyPayLink` (путь онлайн). Настоящей пробной ссылки магазина у нас
 * нет, поэтому у второго номер выдуманный: служба честно ответит «не знаю такой
 * ссылки», и это ровно та ветка пути, которую можно проверить живьём (решение CP/FU).
 * Убирается `fz-live-clean.ts`.
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";
import { hashTicketToken } from "@/lib/classes/ticket";

const TAG = "fzlive";
const day = 24 * 60 * 60 * 1000;

async function studio(suffix: string, name: string) {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner${suffix}`, name: `FZ владелец ${suffix}`, role: "USER" },
  });
  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: name,
      legalName: `${name} GmbH`,
      status: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Вена",
      address: "Fleischmarkt 16, 1010 Wien",
      taxRegime: "VAT",
      taxNumber: "ATU00000000",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const point = await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: `${name} зал`,
      type: "SALES_OFFICE",
      status: "APPROVED",
      lat: 48.2104257,
      lon: 16.3767041,
      city: "Вена",
      countryCode: "AT",
      address: "Fleischmarkt 16",
      timezone: "Europe/Vienna",
    },
  });
  return { owner, co, point };
}

async function main() {
  // ——— студия без приёма платежей ———
  const a = await studio("a", "FZ студия наличные");
  // ——— студия с живой ссылкой оплаты ———
  const b = await studio("b", "FZ студия онлайн");
  await prisma.companyPayLink.create({
    data: {
      companyId: b.co.id,
      linkId: "pl_FZliveTest1",
      merchantId: "m_fzlive",
      merchantName: "FZ live",
      unit: "EUR",
      checkedAt: new Date(),
    },
  });

  // Преподаватель: член команды студии А **без единого права** — он ведёт своё занятие
  // (правило BF) и по слайсу FZ вправе принять наличные.
  const teacher = await prisma.user.create({
    data: { username: `${TAG}_teacher`, name: "Ирина Ветрова", role: "USER" },
  });
  const role = await prisma.companyTeamRole.create({
    data: { companyId: a.co.id, name: "Преподаватель", permissions: { products: "VIEW" } },
  });
  await prisma.companyMember.create({
    data: { companyId: a.co.id, userId: teacher.id, role: "VIEWER", roleId: role.id },
  });

  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "Анна Петрова", firstName: "Анна", lastName: "Петрова", role: "USER" },
  });
  const other = await prisma.user.create({
    data: { username: `${TAG}_other`, name: "Посторонний", role: "USER" },
  });

  const yoga = await prisma.rubric.findFirst({ where: { slug: "yoga" } });
  const made: { company: string; product: string; offer: string; slots: string[] }[] = [];
  for (const [i, s] of [a, b].entries()) {
    const product = await prisma.product.create({
      data: {
        slug: `${TAG}-class-${i}`,
        name: i === 0 ? "FZ йога наличными" : "FZ йога онлайн",
        kind: "CLASS",
        category: "services",
        language: "ru",
        rubricId: yoga?.id ?? null,
        description:
          "Занятие для живого прогона оплаты: место закрепляется записью, а деньги идут мимо платформы — наличными у администратора или через службу оплаты студии.",
        photos: [{ url: "/uploads/products/x/placeholder.jpg" }],
        attributes: [{ key: "capacity", unit: "place", value: "15" }],
        createdByCompanyId: s.co.id,
        publishedAt: new Date(),
        publishConsentVersion: "wpp-1",
      },
    });
    const offer = await prisma.productOffer.create({
      data: {
        companyId: s.co.id,
        productId: product.id,
        price: 25,
        currency: "EUR",
        unit: "place",
        taxPercent: 20,
        cashbackPercent: 3,
        sellCountries: ["AT"],
        sellChannels: ["offline"],
      },
    });
    const slots: string[] = [];
    for (const [k, plus] of [2, 4].entries()) {
      const startsAt = new Date(Date.now() + plus * day);
      const slot = await prisma.classSlot.create({
        data: {
          offerId: offer.id,
          companyId: s.co.id,
          productId: product.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 90 * 60_000),
          timezone: "Europe/Vienna",
          capacity: 15,
          pointId: s.point.id,
          instructorUserId: i === 0 ? teacher.id : null,
        },
      });
      slots.push(slot.id);
      void k;
    }
    made.push({ company: s.co.id, product: product.id, offer: offer.id, slots });
  }

  // Готовая запись «ждём наличные» у студии А: чтобы рабочий лист было чем смотреть.
  const token = "fzlivetickettoken000000000000001";
  const booking = await prisma.classBooking.create({
    data: {
      slotId: made[0].slots[0],
      userId: buyer.id,
      ticketHash: hashTicketToken(token),
      payMethod: "CASH",
      payAmount: 25,
      payCurrency: "EUR",
      nameSharedAt: new Date(),
    },
  });
  await prisma.classSlot.update({ where: { id: made[0].slots[0] }, data: { bookedSeats: 1 } });

  console.log(
    JSON.stringify(
      {
        cashStudio: { company: a.co.id, owner: a.owner.id, slot: made[0].slots[0], product: `${TAG}-class-0` },
        onlineStudio: { company: b.co.id, owner: b.owner.id, slot: made[1].slots[0], product: `${TAG}-class-1` },
        teacher: teacher.id,
        buyer: buyer.id,
        other: other.id,
        booking: booking.id,
        ticket: token,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
