/**
 * Сборка летописи (слайс JH) из того, что уже записано: привязанные чеки, записи на
 * занятия, подарки и свои отметки. Каждый источник читается своим условием, и чужой
 * человек сюда не попадает по построению: все выборки идут по `userId` смотрящего.
 */
import { lifePhotoUrl } from "./files";
import { prisma } from "@/lib/prisma";
import { zonedStartOfDay } from "@/lib/reports/period";
import { shiftMonth, type LifeEvent, type HideableKind } from "./rules";

const pointSelect = { name: true, lat: true, lon: true, city: true } as const;

function money(v: { toString(): string }, currency: string) {
  return { value: v.toString(), currency };
}

export async function readLifeMonth(
  userId: string,
  month: string,
  tz: string,
): Promise<{ events: LifeEvent[]; hidden: LifeEvent[] }> {
  return readLifeRange(userId, zonedStartOfDay(`${month}-01`, tz), zonedStartOfDay(`${shiftMonth(month, 1)}-01`, tz));
}

/**
 * Летопись за промежуток [from, to). Её читают месяц ленты, итоги месяца и года,
 * «в этот день» и значки (слайс JI) — одно чтение на все, иначе итоги разошлись бы
 * с лентой первой же правкой условия (правило BI).
 */
export async function readLifeRange(
  userId: string,
  from: Date,
  to: Date,
): Promise<{ events: LifeEvent[]; hidden: LifeEvent[] }> {
  const now = new Date();

  const [sales, bookings, given, received, marks, hiddenRows] = await Promise.all([
    prisma.sale.findMany({
      where: { buyerUserId: userId, status: "COMPLETED", createdAt: { gte: from, lt: to } },
      select: {
        id: true,
        createdAt: true,
        total: true,
        currency: true,
        company: { select: { displayName: true } },
        point: { select: pointSelect },
        lines: { select: { name: true }, take: 3 },
      },
      orderBy: { createdAt: "asc" },
      take: 2000,
    }),
    prisma.classBooking.findMany({
      where: {
        userId,
        status: { in: ["ATTENDED", "BOOKED"] },
        slot: { startsAt: { gte: from, lt: to, lte: now }, status: { not: "CANCELLED" } },
      },
      select: {
        id: true,
        status: true,
        slot: {
          select: {
            startsAt: true,
            online: true,
            product: { select: { name: true } },
            company: { select: { displayName: true } },
            point: { select: pointSelect },
          },
        },
      },
      take: 2000,
    }),
    prisma.gift.findMany({
      where: { giverUserId: userId, acceptedAt: { gte: from, lt: to } },
      select: giftSelect,
      take: 200,
    }),
    prisma.gift.findMany({
      where: { acceptedByUserId: userId, acceptedAt: { gte: from, lt: to } },
      select: giftSelect,
      take: 200,
    }),
    prisma.lifeMark.findMany({
      where: { userId, at: { gte: from, lt: to } },
      orderBy: { at: "asc" },
      take: 1000,
    }),
    prisma.lifeHidden.findMany({ where: { userId }, select: { kind: true, refId: true } }),
  ]);

  const all: LifeEvent[] = [];
  for (const s of sales) {
    all.push({
      kind: "purchase",
      refId: s.id,
      at: s.createdAt,
      lat: s.point?.lat ?? null,
      lon: s.point?.lon ?? null,
      place: s.point?.name ?? null,
      city: s.point?.city ?? null,
      title: s.company.displayName,
      detail: s.lines.map((l) => l.name).join(", ") || null,
      amount: money(s.total, s.currency),
      attendance: null,
      href: `/cabinet/receipts/${s.id}`,
    });
  }
  for (const b of bookings) {
    const p = b.slot.online ? null : b.slot.point;
    all.push({
      kind: "class",
      refId: b.id,
      at: b.slot.startsAt,
      lat: p?.lat ?? null,
      lon: p?.lon ?? null,
      place: p?.name ?? null,
      city: p?.city ?? null,
      title: b.slot.product.name,
      detail: b.slot.company.displayName,
      amount: null,
      attendance: b.status === "ATTENDED" ? "attended" : "unmarked",
      href: `/cabinet/classes`,
    });
  }
  for (const g of given) all.push(giftEvent("giftGiven", g));
  for (const g of received) all.push(giftEvent("giftReceived", g));
  for (const m of marks) {
    all.push({
      kind: "mark",
      refId: m.id,
      at: m.at,
      lat: m.lat,
      lon: m.lon,
      place: m.placeLabel,
      city: null,
      title: m.placeLabel ?? "",
      detail: m.note,
      amount: null,
      attendance: null,
      href: null,
      photo: m.photoName ? lifePhotoUrl(m.id, m.photoName) : null,
    });
  }

  const hiddenSet = new Set(hiddenRows.map((h) => `${h.kind}:${h.refId}`));
  const events: LifeEvent[] = [];
  const hidden: LifeEvent[] = [];
  for (const e of all) (hiddenSet.has(`${e.kind}:${e.refId}`) ? hidden : events).push(e);
  return { events, hidden };
}

const giftSelect = {
  id: true,
  acceptedAt: true,
  booking: { select: { slot: { select: { product: { select: { name: true } }, company: { select: { displayName: true } } } } } },
  pass: { select: { product: { select: { name: true } }, company: { select: { displayName: true } } } },
} as const;

type GiftRow = {
  id: string;
  acceptedAt: Date | null;
  booking: { slot: { product: { name: string }; company: { displayName: string } } } | null;
  pass: { product: { name: string }; company: { displayName: string } } | null;
};

function giftEvent(kind: "giftGiven" | "giftReceived", g: GiftRow): LifeEvent {
  const item = g.booking?.slot ?? g.pass;
  return {
    kind,
    refId: g.id,
    at: g.acceptedAt ?? new Date(0),
    lat: null,
    lon: null,
    place: null,
    city: null,
    title: item?.product.name ?? "",
    detail: item?.company.displayName ?? null,
    amount: null,
    attendance: null,
    href: null,
  };
}

/** Есть ли у человека право скрыть это событие: исходная строка обязана быть его. */
export async function ownsLifeSource(userId: string, kind: HideableKind, refId: string): Promise<boolean> {
  switch (kind) {
    case "purchase":
      return (await prisma.sale.count({ where: { id: refId, buyerUserId: userId } })) > 0;
    case "class":
      return (await prisma.classBooking.count({ where: { id: refId, userId } })) > 0;
    case "giftGiven":
      return (await prisma.gift.count({ where: { id: refId, giverUserId: userId } })) > 0;
    case "giftReceived":
      return (await prisma.gift.count({ where: { id: refId, acceptedByUserId: userId } })) > 0;
  }
}
