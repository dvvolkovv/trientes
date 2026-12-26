/** Чтение фактов второго фактора из базы и сеанса (правило — `factor.ts`, слайс IZ). */
import { prisma } from "@/lib/prisma";
import { currentSessionStamps } from "@/lib/session-fresh";
import type { FactorFacts } from "@/lib/pay-link/factor";

/** Факты фактора человека в текущем сеансе. */
export async function readFactor(userId: string): Promise<FactorFacts> {
  const [mfa, stamps] = await Promise.all([
    prisma.staffMfa.findUnique({ where: { userId }, select: { confirmedAt: true, disabledAt: true } }),
    currentSessionStamps(),
  ]);
  return {
    enrolled: Boolean(mfa?.confirmedAt && !mfa.disabledAt),
    mfaAt: stamps?.mfaAt ?? null,
  };
}
