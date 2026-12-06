// Database-backed половина кнопки «я принимаю эту монету». Отделена от
// coin-card-merchant-cta.ts по тому же принципу, что coin-card-viewer.ts от
// coin-card-access.ts: чистые ссылки остаются тестируемыми.

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  pickMerchantCompanies,
  type MerchantCompany,
  type MerchantCta,
} from "@/lib/coin-card-merchant-cta";
import { NOT_DELETED } from "@/lib/soft-delete";
import { LIVE_PAY_LINK, acquiringAcceptsSymbol } from "@/lib/pay-link/acquiring-acceptance";

/**
 * Без кеша — состояние зависит от сессии, а число точек должно обновляться
 * сразу после одобрения модератором.
 */
export async function getMerchantCta(cardId: string): Promise<MerchantCta> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { kind: "login" };

  // Права на точки даёт членство, а не Company.ownerUserId (командные аккаунты).
  const memberships = await prisma.companyMember.findMany({
    where: { userId, role: { in: ["OWNER", "EDITOR"] }, company: NOT_DELETED },
    orderBy: { createdAt: "asc" },
    select: { company: { select: { id: true, displayName: true, status: true } } },
  });
  if (memberships.length === 0) return { kind: "register_company" };

  const companyIds = memberships.map((m) => m.company.id);
  // Принимает ли службу оплаты сама монета (решение владельца 6 декабря): нет —
  // ни одна точка принимающей не считается, сколько бы их ни было.
  const card = await prisma.coinCard.findUnique({ where: { id: cardId }, select: { symbol: true } });
  const accepted = await acquiringAcceptsSymbol(card?.symbol ?? null);
  // Одним запросом: сколько точек каждой компании уже принимают эту карточку.
  const grouped = await prisma.companyPoint.groupBy({
    by: ["companyId"],
    // Приём монеты доказывает служба оплаты (решение владельца 6 декабря): точка
    // считается принимающей, когда у предприятия живая ссылка приёма платежей и
    // служба эту монету принимает. Своих отметок у точек больше нет.
    where: { companyId: { in: companyIds }, company: { ...LIVE_PAY_LINK }, ...NOT_DELETED },
    _count: { _all: true },
  });
  const byCompany = accepted
    ? new Map(grouped.map((g) => [g.companyId, g._count._all]))
    : new Map<string, number>();

  const rows: MerchantCompany[] = memberships.map((m) => ({
    id: m.company.id,
    displayName: m.company.displayName,
    status: m.company.status,
    acceptedPoints: byCompany.get(m.company.id) ?? 0,
  }));
  return { kind: "choose", ...pickMerchantCompanies(rows) };
}
