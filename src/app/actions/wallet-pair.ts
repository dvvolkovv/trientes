"use server";

/**
 * Сопряжение кошелька по QR (слайс ID) — наша сторона: выдать код и спросить, пришёл ли
 * кошелёк.
 *
 * Свежесть входа проверяется **здесь**, при выдаче: у приёмника (`/api/wallet-pair/[code]`)
 * нашего сеанса нет вовсе, и подтверждать личность ему нечем. Код живёт десять минут, то
 * есть меньше четверти часа свежести, — поэтому подтверждение не успевает протухнуть.
 */
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { checkCsrf } from "@/lib/csrf";
import { NOT_DELETED } from "@/lib/soft-delete";
import { currentFreshLoginAt } from "@/lib/session-fresh";
import { loginFresh } from "@/lib/pay-link/rules";
import { pairUrl, pairingState, type PairingTarget } from "@/lib/pay-link/pairing";
import { latestPairing, startPairing } from "@/lib/pay-link/pairing-store";
import { finishPairing } from "@/lib/pay-link/pairing-finish";
import { clientIp } from "@/lib/client-ip";
import { readFactor } from "@/lib/pay-link/factor-read";
import { factorDenial } from "@/lib/pay-link/factor";
import { parsePayoutReason } from "@/lib/pay-link/payout-change-rules";

export type PairFail = { ok: false; reason: string };

export type PairTargetInput = { kind: "personal" } | { kind: "company"; companyId: string };

/** Кто перед нами и вправе ли он звать эту цель. Правила те же, что у двери ввода руками. */
async function requireTarget(
  input: PairTargetInput,
): Promise<{ ok: true; userId: string; target: PairingTarget } | PairFail> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false, reason: "unauth" };

  if (input.kind === "personal") return { ok: true, userId, target: { kind: "personal" } };

  // Получателя денег предприятия меняет только владелец (решение CP): это не настройка
  // раздела, а выдача прав на чужие деньги.
  const [company, member] = await Promise.all([
    prisma.company.findFirst({
      where: { id: input.companyId, ...NOT_DELETED },
      select: { id: true, suspendedAt: true },
    }),
    prisma.companyMember.findUnique({
      where: { companyId_userId: { companyId: input.companyId, userId } },
      select: { role: true },
    }),
  ]);
  if (!company || !member || member.role !== "OWNER") return { ok: false, reason: "not_found" };
  if (company.suspendedAt) return { ok: false, reason: "suspended" };
  return { ok: true, userId, target: { kind: "company", companyId: company.id } };
}

export async function startWalletPairing(
  csrf: string,
  input: PairTargetInput,
): Promise<{ ok: true; code: string; url: string; expiresAt: string } | PairFail> {
  const me = await requireTarget(input);
  if (!me.ok) return me;
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };

  const now = new Date();
  if (!loginFresh(await currentFreshLoginAt(), now)) return { ok: false, reason: "stale_login" };
  // Код сопряжения — дверь к получателю денег: без кода из приложения его не выдаём
  // (слайс IZ). Иначе украденного пароля хватило бы, чтобы показать QR своему кошельку.
  const denied = factorDenial(await readFactor(me.userId), now);
  if (denied) return { ok: false, reason: denied };

  const started = await startPairing({ userId: me.userId, target: me.target, now });
  if ("error" in started) return { ok: false, reason: started.error };
  return {
    ok: true,
    code: started.code,
    url: pairUrl(started.code),
    expiresAt: started.expiresAt.toISOString(),
  };
}

export type PairPoll =
  | { ok: true; state: "none" }
  | {
      ok: true;
      state: "live";
      code: string;
      url: string;
      expiresAt: string;
      /** Кошелёк прислал ссылку и ждёт подтверждения владельца (починка IG). */
      proposed?: string;
    }
  | { ok: true; state: "done"; outcome: string; linkId: string }
  | { ok: true; state: "expired" }
  | PairFail;

/**
 * Пришёл ли кошелёк. Своя выборка, а не перерисовка страницы: `router.refresh()` в тике
 * опроса сбрасывает кэш роутера и даёт шторм префетчей (починки GA и GB).
 */
export async function pollWalletPairing(input: PairTargetInput): Promise<PairPoll> {
  const me = await requireTarget(input);
  if (!me.ok) return me;

  const row = await latestPairing(me.userId, me.target);
  if (!row) return { ok: true, state: "none" };
  if (row.usedAt !== null) {
    return row.linkId
      ? { ok: true, state: "done", outcome: row.outcome ?? "install", linkId: row.linkId }
      : { ok: true, state: "none" };
  }
  const state = pairingState({ ...row, code: row.code, kind: "PERSONAL", userId: me.userId, companyId: null }, new Date());
  if (state !== "live") return { ok: true, state: "expired" };
  return {
    ok: true,
    state: "live",
    code: row.code,
    url: pairUrl(row.code),
    expiresAt: row.expiresAt.toISOString(),
    // Без этого человек смотрел бы на QR и не знал, что от него ждут подтверждения —
    // ровно дефект «кнопка гасла без объяснения» (BG).
    proposed: row.proposedLinkId ?? undefined,
  };
}

/**
 * Применить ссылку (страница `/{locale}/w/<код>`) — **единственная** дверь, за которой
 * платёжная ссылка действительно подключается: приёмник кошелька только предлагает
 * (починка IG). Пустая `rawLink` означает «подтверждаю то, что предложил кошелёк».
 */
export async function finishWalletPairing(
  csrf: string,
  code: string,
  rawLink: string,
  rawReason?: string,
): Promise<{ ok: true; applied: boolean; kind?: string; effectiveAt?: string; review?: boolean } | PairFail> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false, reason: "unauth" };
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };

  const h = await headers();
  const done = await finishPairing({
    rawCode: code,
    rawLink,
    byUserId: userId,
    factor: await readFactor(userId),
    reason: parsePayoutReason(rawReason) ?? undefined,
    actor: {
      userId,
      ip: clientIp(new Request("https://trientes.org", { headers: h })),
      userAgent: h.get("user-agent"),
    },
  });
  if (!done.ok) return { ok: false, reason: done.reason };
  revalidatePath("/", "layout");
  if (done.applied) return { ok: true, applied: true, kind: done.kind };
  if ("review" in done) return { ok: true, applied: false, review: true, effectiveAt: done.cooldownUntil.toISOString() };
  return { ok: true, applied: false, effectiveAt: done.effectiveAt.toISOString() };
}
