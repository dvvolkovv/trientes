/**
 * Кто причастен к паспорту товара (слайс EO, ТЗ WPP 16.3) — **одно правило на весь
 * проект**.
 *
 * Паспорт это карточка мира (BB), и заинтересованных предприятий у него много: стюард,
 * продавцы со своими предложениями и участники, которым открыты блоки (ED). Отзыв партии
 * (DV) уже выбирал продавцов своим запросом; вторая правда о том же разошлась бы с первой
 * (болезнь своей копии списка локалей из уборки AU), поэтому выборка здесь одна, а её
 * чистая часть видна тесту.
 */
import { prisma } from "@/lib/prisma";

/** Старшинство ролей: одно предприятие — одна строка, и роль у неё самая сильная. */
export const PASSPORT_ROLES = ["steward", "seller", "member"] as const;
export type PassportRole = (typeof PASSPORT_ROLES)[number];

export type AudienceEntry = { companyId: string; role: PassportRole };

/**
 * Получателей на одно событие. Сторож, а не норма: у паспорта мира продавцов бывают
 * десятки, и обход должен быть конечным. Обрезанный веер называется числом в логе —
 * молчаливое обрезание читалось бы как «оповестили всех» (правило BK).
 */
export const MAX_AUDIENCE = 100;

export type AudienceInput = {
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
  offerCompanyIds: readonly string[];
  memberCompanyIds: readonly string[];
};

/**
 * Чистое правило. Стюард — хозяин, иначе создатель (дословно `stewardCompanyId` в DH):
 * писать обоим незачем, до передачи владения хозяина нет вовсе, после — создатель уже не
 * решает ни правок, ни заявок.
 */
export function buildPassportAudience(input: AudienceInput): { entries: AudienceEntry[]; dropped: number } {
  const byCompany = new Map<string, PassportRole>();
  const add = (companyId: string | null | undefined, role: PassportRole) => {
    if (!companyId) return;
    const had = byCompany.get(companyId);
    if (had === undefined || PASSPORT_ROLES.indexOf(role) < PASSPORT_ROLES.indexOf(had)) {
      byCompany.set(companyId, role);
    }
  };

  add(input.ownerCompanyId ?? input.createdByCompanyId, "steward");
  for (const id of input.offerCompanyIds) add(id, "seller");
  for (const id of input.memberCompanyIds) add(id, "member");

  const all = [...byCompany.entries()].map(([companyId, role]) => ({ companyId, role }));
  // Порядок устойчив и осмыслен: стюард первым, дальше продавцы, дальше участники —
  // обрезанный веер отрезает менее причастных, а не случайных.
  all.sort((a, b) => PASSPORT_ROLES.indexOf(a.role) - PASSPORT_ROLES.indexOf(b.role));
  return { entries: all.slice(0, MAX_AUDIENCE), dropped: Math.max(0, all.length - MAX_AUDIENCE) };
}

/**
 * Живая аудитория из базы. Удалённое предприятие в веер не идёт; **снятое надзором тоже
 * получает событие** — оно живое, и его учётная система ведёт свои дела дальше, а наружу
 * его вебхук всё равно не шлёт (охранник стоит в очереди доставок CO).
 */
export async function readPassportAudience(productId: string): Promise<{ entries: AudienceEntry[]; dropped: number }> {
  const now = new Date();
  const [product, offers, members] = await Promise.all([
    prisma.product.findUnique({
      where: { id: productId },
      select: { ownerCompanyId: true, createdByCompanyId: true },
    }),
    prisma.productOffer.findMany({
      where: { productId, company: { deletedAt: null } },
      select: { companyId: true },
    }),
    prisma.productMember.findMany({
      where: {
        productId,
        revokedAt: null,
        company: { deletedAt: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { companyId: true },
    }),
  ]);
  if (!product) return { entries: [], dropped: 0 };
  return buildPassportAudience({
    ownerCompanyId: product.ownerCompanyId,
    createdByCompanyId: product.createdByCompanyId,
    offerCompanyIds: offers.map((o) => o.companyId),
    memberCompanyIds: members.map((m) => m.companyId),
  });
}
