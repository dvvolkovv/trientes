"use server";

/**
 * Личный приём платежей (слайс IA). Единственная дверь к номеру личной ссылки.
 *
 * Калитка здесь — сам сеанс: это кошелёк самого человека, ни предприятия, ни роли, ни
 * верификации тут нет (разбор в `src/lib/pay-link/personal.ts`). Всё остальное — как в
 * CP: разбор ввода парсером адресов, код привязки, свежий вход, служба спрашивается
 * **заново** при сохранении, в базу идёт только её ответ.
 *
 * Проверки **на сервере**, а не скрытием кнопки: серверное действие вызывается прямым
 * запросом (дыра, которую живой прогон BA нашёл у `startMfaEnrollment`).
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { checkCsrf } from "@/lib/csrf";
import { clientIp } from "@/lib/client-ip";
import { currentFreshLoginAt } from "@/lib/session-fresh";
import { parsePayLinkInput } from "@/lib/pay-link/parse";
import { fetchPayLink } from "@/lib/pay-link/service";
import { bindMatches, codeUsable, CODE_TTL_MS, newPairingCode } from "@/lib/pay-link/code";
import { linkTakenElsewhere } from "@/lib/pay-link/taken";
import { checkLinkRateLimit, recordLinkCheck } from "@/lib/pay-link/limits";
import { planPersonalPayLink, readPersonalPayState, type PersonalPlan } from "@/lib/pay-link/personal";
import { applyPayLink } from "@/lib/pay-link/apply";
import { readFactor } from "@/lib/pay-link/factor-read";
import { factorDenial } from "@/lib/pay-link/factor";
import { cancelPayoutChange, hasPendingPayoutChange } from "@/lib/pay-link/payout-change";
import { parsePayoutReason } from "@/lib/pay-link/payout-change-rules";
import { resumePayLink, stopPayLink } from "@/lib/pay-link/stop";

export type PersonalPayFail = { ok: false; reason: string };

export type PersonalPayPreview = {
  ok: true;
  linkId: string;
  merchant: string;
  merchantId: string;
  title: string;
  amount: string | null;
  unit: string;
  coinSymbol: string | null;
  plan: PersonalPlan["kind"];
  denyReason?: string;
};

/** Кто перед нами: вошедший человек, и больше ничего. */
async function requireMe(): Promise<{ ok: true; userId: string } | PersonalPayFail> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { ok: false, reason: "unauth" };
  return { ok: true, userId };
}

/** Живой код этого человека; `null` — надо выдать новый. */
async function liveCode(userId: string, now: Date) {
  const row = await prisma.personalPayCode.findFirst({
    where: { userId, usedAt: null },
    orderBy: { createdAt: "desc" },
  });
  return codeUsable(row, now) ? row : null;
}

/**
 * Выдать одноразовый код привязки ссылки. Прежние невостребованные гасятся: просьба
 * о новом коде отменяет прежнюю (прецедент — ссылка сброса пароля).
 */
export async function issuePersonalPayCode(
  csrf: string,
): Promise<{ ok: true; code: string; expiresAt: string } | PersonalPayFail> {
  const me = await requireMe();
  if (!me.ok) return me;
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };
  const code = newPairingCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await prisma.personalPayCode.updateMany({
    where: { userId: me.userId, usedAt: null },
    data: { usedAt: new Date() },
  });
  await prisma.personalPayCode.create({ data: { userId: me.userId, code, expiresAt } });
  return { ok: true, code, expiresAt: expiresAt.toISOString() };
}

async function planFor(userId: string, linkId: string, merchantId: string, bind: string | null) {
  const now = new Date();
  const [state, freshLoginAt, code, takenElsewhere, factor, pendingChange] = await Promise.all([
    readPersonalPayState(userId),
    currentFreshLoginAt(),
    liveCode(userId, now),
    linkTakenElsewhere(linkId, { kind: "personal", userId }),
    readFactor(userId),
    hasPendingPayoutChange({ kind: "personal" }, userId),
  ]);
  return planPersonalPayLink({
    current: state.link ? { linkId: state.link.linkId, merchantId: state.link.merchantId } : null,
    next: { linkId, merchantId },
    now,
    freshLoginAt,
    codeOk: code !== null && bindMatches(bind, code.code),
    takenElsewhere,
    factor,
    pendingChange,
  });
}

/**
 * Спросить службу и сказать человеку, что получится. Ничего не сохраняет: непроверенное
 * в базу не ложится, а проверенное сохраняет только `savePersonalPayLink`, и он
 * спрашивает службу заново.
 */
export async function checkPersonalPayLink(
  raw: string,
  csrf: string,
): Promise<PersonalPayPreview | PersonalPayFail> {
  const me = await requireMe();
  if (!me.ok) return me;
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };

  const parsed = parsePayLinkInput(raw);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const h = await headers();
  const ip = clientIp(new Request("https://trientes.org", { headers: h })) ?? "unknown";
  // Потолок считается **до** запроса наружу: отказ не должен стоить чужой службе
  // вызова, а расход пишется до работы (приём BC).
  const limit = await checkLinkRateLimit(ip, me.userId);
  if (limit.blocked) return { ok: false, reason: "too_many_checks" };
  await recordLinkCheck(ip, me.userId);

  const outcome = await fetchPayLink(parsed.linkId);
  if (outcome.kind === "missing") return { ok: false, reason: "link_missing" };
  if (outcome.kind === "off") return { ok: false, reason: "link_off" };
  if (outcome.kind === "later") return { ok: false, reason: "link_later" };

  const plan = await planFor(me.userId, parsed.linkId, outcome.info.merchantId, outcome.info.bind);
  return {
    ok: true,
    linkId: parsed.linkId,
    merchant: outcome.info.merchant,
    merchantId: outcome.info.merchantId,
    title: outcome.info.title,
    amount: outcome.info.amount,
    unit: outcome.info.unit,
    coinSymbol: outcome.info.coinSymbol,
    plan: plan.kind,
    denyReason: plan.kind === "deny" ? plan.reason : undefined,
  };
}

/**
 * Подключить ссылку. Служба спрашивается заново — браузеру на подтверждении не верим.
 * Решает и пишет единственная дверь записи (`applyPayLink`): другой магазин уходит на
 * проверку комплаенса, а не встаёт сразу (слайс IZ).
 */
export async function savePersonalPayLink(
  raw: string,
  csrf: string,
  rawReason?: string,
): Promise<
  | { ok: true; kind: "install" | "replace" }
  | { ok: true; kind: "review"; cooldownUntil: string }
  | PersonalPayFail
> {
  const me = await requireMe();
  if (!me.ok) return me;
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };

  const parsed = parsePayLinkInput(raw);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const outcome = await fetchPayLink(parsed.linkId);
  if (outcome.kind === "missing") return { ok: false, reason: "link_missing" };
  if (outcome.kind === "off") return { ok: false, reason: "link_off" };
  if (outcome.kind === "later") return { ok: false, reason: "link_later" };

  const now = new Date();
  const [code, freshLoginAt, factor] = await Promise.all([
    liveCode(me.userId, now),
    currentFreshLoginAt(),
    readFactor(me.userId),
  ]);
  const codeOk = code !== null && bindMatches(outcome.info.bind, code.code);
  const h = await headers();
  const applied = await applyPayLink({
    target: { kind: "personal" },
    userId: me.userId,
    linkId: parsed.linkId,
    info: outcome.info,
    codeOk,
    freshLoginAt,
    factor,
    reason: parsePayoutReason(rawReason) ?? undefined,
    actor: {
      userId: me.userId,
      ip: clientIp(new Request("https://trientes.org", { headers: h })),
      userAgent: h.get("user-agent"),
    },
    now,
  });
  if (!applied.ok) return { ok: false, reason: applied.reason };

  // Код гасится **после** решения, а не до: промахнувшийся мимо правила иначе остался
  // бы без кода (правило AR о задаче капчи).
  if (code && codeOk) {
    await prisma.personalPayCode.updateMany({
      where: { id: code.id, usedAt: null },
      data: { usedAt: now },
    });
  }
  revalidatePath("/", "layout");
  if (applied.applied) return { ok: true, kind: applied.kind === "install" ? "install" : "replace" };
  if ("review" in applied) return { ok: true, kind: "review", cooldownUntil: applied.cooldownUntil.toISOString() };
  return { ok: false, reason: "unexpected" };
}

async function actorOf(userId: string) {
  const h = await headers();
  return {
    userId,
    ip: clientIp(new Request("https://trientes.org", { headers: h })),
    userAgent: h.get("user-agent"),
  };
}

/**
 * Остановить приём — сразу, по коду из приложения (слайс IZ). Строку **не удаляем**:
 * удаление отпирало кошелёк, следующая ссылка вставала бы первой установкой.
 */
export async function dropPersonalPayLink(csrf: string): Promise<{ ok: true } | PersonalPayFail> {
  const me = await requireMe();
  if (!me.ok) return me;
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };
  const denied = factorDenial(await readFactor(me.userId), new Date());
  if (denied) return { ok: false, reason: denied };
  const done = await stopPayLink({ kind: "personal" }, me.userId, await actorOf(me.userId));
  if (!done) return { ok: false, reason: "no_link" };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Вернуть остановленный приём. По коду: это снова получатель денег. */
export async function resumePersonalPayLink(csrf: string): Promise<{ ok: true } | PersonalPayFail> {
  const me = await requireMe();
  if (!me.ok) return me;
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };
  const denied = factorDenial(await readFactor(me.userId), new Date());
  if (denied) return { ok: false, reason: denied };
  const done = await resumePayLink({ kind: "personal" }, me.userId, await actorOf(me.userId));
  if (!done) return { ok: false, reason: "no_link" };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Отменить просьбу о смене кошелька. Кода не требует: отмена защищает, а не уводит. */
export async function cancelPersonalPayoutChange(csrf: string): Promise<{ ok: true } | PersonalPayFail> {
  const me = await requireMe();
  if (!me.ok) return me;
  if (!(await checkCsrf(csrf))) return { ok: false, reason: "csrf" };
  const done = await cancelPayoutChange({ target: { kind: "personal" }, userId: me.userId });
  if (!done) return { ok: false, reason: "no_pending" };
  revalidatePath("/", "layout");
  return { ok: true };
}
