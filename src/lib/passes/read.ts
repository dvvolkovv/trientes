/**
 * Выборки абонементов (слайс DJ). Одна сборка карточки на все поверхности — кабинет
 * продавца, кабинет покупателя и страница-предъявитель по QR: вторая сборка одной
 * карточки в этом проекте уже расходилась с первой (живой прогон BX).
 */
import { prisma } from "@/lib/prisma";
import { BRAND_QR_SELECT, type BrandQr, brandQrOf } from "@/lib/brand-qr";
import { holderLabel, passState, visitsLeft, type PassState } from "@/lib/passes/rules";
import { attrValueOf, pickAttributes } from "@/lib/products/variants";

const PASS_SELECT = {
  id: true,
  number: true,
  status: true,
  totalVisits: true,
  usedVisits: true,
  validDays: true,
  activationPrefix: true,
  activationExpiresAt: true,
  activatedAt: true,
  tokenGen: true,
  expiresAt: true,
  issuedToName: true,
  issuedToEmail: true,
  cancelReason: true,
  cancelledAt: true,
  createdAt: true,
  saleId: true,
  companyId: true,
  productId: true,
  appliesToProductId: true,
  holderUserId: true,
  holder: { select: { firstName: true, lastName: true, username: true, name: true } },
  // Фирменный QR (слайс HD): карточку-пропуск показывают у стойки, и код на ней — код предприятия.
  company: { select: { id: true, displayName: true, legalName: true, ...BRAND_QR_SELECT } },
  // Характеристики нужны правилу подарка (HR): `transferable: "no"` — заявление продавца,
  // и его мы уважаем. Вариант наследует их от модели (DT), поэтому читаем обе строки.
  product: {
    select: {
      id: true,
      slug: true,
      name: true,
      attributes: true,
      parent: { select: { attributes: true } },
    },
  },
  appliesTo: { select: { id: true, slug: true, name: true } },
} as const;

export type PassVisitRow = {
  id: string;
  at: Date;
  slotStartsAt: Date | null;
  slotTimezone: string | null;
  slotProductName: string | null;
  note: string | null;
  revertedAt: Date | null;
  revertReason: string | null;
};

export type PassCard = {
  id: string;
  number: number;
  state: PassState;
  status: "ISSUED" | "ACTIVE" | "CANCELLED";
  totalVisits: number | null;
  usedVisits: number;
  visitsLeft: number | null;
  validDays: number | null;
  activationPrefix: string;
  activationExpiresAt: Date;
  activatedAt: Date | null;
  /** Поколение предъявителя (HR): передача владения гасит прежнюю ссылку. */
  tokenGen: number;
  expiresAt: Date | null;
  issuedToName: string | null;
  issuedToEmail: string | null;
  cancelReason: string | null;
  createdAt: Date;
  saleId: string | null;
  companyId: string;
  companyName: string;
  companyLogoUrl: string | null;
  /** Фирменный вид кода предприятия (слайс HD); настройки нет — обычный чёрный. */
  brand: BrandQr;
  productId: string;
  productName: string;
  productSlug: string;
  appliesToName: string | null;
  appliesToProductId: string | null;
  holderUserId: string | null;
  /** Имя владельца для карточки; не активирован — null, и тогда печатается «кому выписан». */
  holderName: string | null;
  /** Продавец разрешает передачу (слайс HR): «нет» в характеристиках закрывает подарок. */
  transferable: boolean;
  visits: PassVisitRow[];
};

type RawPass = Awaited<ReturnType<typeof prisma.pass.findFirst<{ select: typeof PASS_SELECT }>>>;

function buildCard(raw: NonNullable<RawPass>, visits: PassVisitRow[] = []): PassCard {
  const view = {
    status: raw.status,
    totalVisits: raw.totalVisits,
    usedVisits: raw.usedVisits,
    expiresAt: raw.expiresAt,
    activationExpiresAt: raw.activationExpiresAt,
  };
  return {
    id: raw.id,
    number: raw.number,
    state: passState(view),
    status: raw.status,
    totalVisits: raw.totalVisits,
    usedVisits: raw.usedVisits,
    visitsLeft: visitsLeft(view),
    validDays: raw.validDays,
    activationPrefix: raw.activationPrefix,
    activationExpiresAt: raw.activationExpiresAt,
    activatedAt: raw.activatedAt,
    tokenGen: raw.tokenGen,
    expiresAt: raw.expiresAt,
    issuedToName: raw.issuedToName,
    issuedToEmail: raw.issuedToEmail,
    cancelReason: raw.cancelReason,
    createdAt: raw.createdAt,
    saleId: raw.saleId,
    companyId: raw.companyId,
    companyName: raw.company.displayName || raw.company.legalName,
    companyLogoUrl: raw.company.logoUrl,
    brand: brandQrOf(raw.company),
    productId: raw.productId,
    productName: raw.product.name,
    productSlug: raw.product.slug,
    appliesToName: raw.appliesTo?.name ?? null,
    appliesToProductId: raw.appliesToProductId,
    transferable:
      attrValueOf(pickAttributes(raw.product.attributes, raw.product.parent?.attributes), "transferable") !== "no",
    holderUserId: raw.holderUserId,
    holderName: raw.holder ? holderLabel(raw.holder) : null,
    visits,
  };
}

const VISIT_SELECT = {
  id: true,
  at: true,
  note: true,
  revertedAt: true,
  revertReason: true,
  slot: { select: { startsAt: true, timezone: true, product: { select: { name: true } } } },
} as const;

type RawVisit = {
  id: string;
  at: Date;
  note: string | null;
  revertedAt: Date | null;
  revertReason: string | null;
  slot: { startsAt: Date; timezone: string; product: { name: string } } | null;
};

function buildVisits(rows: readonly RawVisit[]): PassVisitRow[] {
  return rows.map((v) => ({
    id: v.id,
    at: v.at,
    slotStartsAt: v.slot?.startsAt ?? null,
    slotTimezone: v.slot?.timezone ?? null,
    slotProductName: v.slot?.product.name ?? null,
    note: v.note,
    revertedAt: v.revertedAt,
    revertReason: v.revertReason,
  }));
}

async function withVisits(raw: NonNullable<RawPass>): Promise<PassCard> {
  const rows = await prisma.passVisit.findMany({
    where: { passId: raw.id },
    orderBy: { at: "desc" },
    take: 200,
    select: VISIT_SELECT,
  });
  return buildCard(raw, buildVisits(rows));
}

export async function readCompanyPass(companyId: string, passId: string): Promise<PassCard | null> {
  const raw = await prisma.pass.findFirst({ where: { id: passId, companyId }, select: PASS_SELECT });
  return raw ? withVisits(raw) : null;
}

export async function readHolderPass(userId: string, passId: string): Promise<PassCard | null> {
  const raw = await prisma.pass.findFirst({
    where: { id: passId, holderUserId: userId },
    select: PASS_SELECT,
  });
  return raw ? withVisits(raw) : null;
}

export async function readPassByTokenHash(hash: string): Promise<PassCard | null> {
  const raw = await prisma.pass.findUnique({ where: { tokenHash: hash }, select: PASS_SELECT });
  return raw ? withVisits(raw) : null;
}

export type PassFilter = "all" | "active" | "issued" | "closed";

export async function readCompanyPasses(
  companyId: string,
  filter: PassFilter = "all",
  take = 100,
): Promise<PassCard[]> {
  const now = new Date();
  const where =
    filter === "issued"
      ? { companyId, status: "ISSUED" as const, activationExpiresAt: { gt: now } }
      : filter === "active"
        ? {
            companyId,
            status: "ACTIVE" as const,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          }
        : filter === "closed"
          ? {
              companyId,
              OR: [
                { status: "CANCELLED" as const },
                { status: "ISSUED" as const, activationExpiresAt: { lte: now } },
                { status: "ACTIVE" as const, expiresAt: { lte: now } },
              ],
            }
          : { companyId };
  const rows = await prisma.pass.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
    select: PASS_SELECT,
  });
  return rows.map((raw) => buildCard(raw));
}

export async function readHolderPasses(userId: string, take = 100): Promise<PassCard[]> {
  const rows = await prisma.pass.findMany({
    where: { holderUserId: userId },
    orderBy: { createdAt: "desc" },
    take,
    select: PASS_SELECT,
  });
  return rows.map((raw) => buildCard(raw));
}

export function countHolderPasses(userId: string): Promise<number> {
  return prisma.pass.count({ where: { holderUserId: userId } });
}

/** Сколько абонементов предприятие выпустило за сутки: счёт до работы (приём BC). */
export function countIssuedToday(companyId: string): Promise<number> {
  const since = new Date(Date.now() - 86_400_000);
  return prisma.pass.count({ where: { companyId, createdAt: { gte: since } } });
}

/**
 * Годные абонементы человека на это занятие: предприятие то же, сужение совпадает,
 * состояние `ACTIVE`. Отбор по «годности» идёт **правилом** (`passState`), а условия
 * запроса — его ускорение (приём `offerVisible` в BC).
 */
export async function readUsablePassesForProduct(input: {
  userId: string;
  companyId: string;
  productId: string;
}): Promise<PassCard[]> {
  const now = new Date();
  const rows = await prisma.pass.findMany({
    where: {
      holderUserId: input.userId,
      companyId: input.companyId,
      status: "ACTIVE",
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      AND: [{ OR: [{ appliesToProductId: null }, { appliesToProductId: input.productId }] }],
    },
    orderBy: { createdAt: "asc" },
    select: PASS_SELECT,
  });
  return rows
    .map((raw) => buildCard(raw))
    .filter((card) => card.state === "ACTIVE");
}
