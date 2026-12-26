/**
 * Завершение сопряжения (слайс ID): ядро, общее для двух дверей.
 *
 * Применяет ссылку **только владелец кода своим сеансом** — со страницы
 * `/{locale}/w/[code]`, набрав номер руками или подтвердив то, что предложил кошелёк.
 * Приёмник `/api/wallet-pair/[code]` сюда не ходит вовсе: своего сеанса у кошелька нет, а
 * код сопряжения видно на экране, и применять по подсмотренному коду значит отдать чужие
 * платежи перехватившему (С-1, найдена координатором DEX 22.12.2026 — починка IG).
 *
 * Поэтому `byUserId` **обязателен**: забытый вызов падает на сборке, а не пускает молча
 * (то же правило, которым `canWrite` требует раздел — BE).
 */
import { parsePayLinkInput } from "@/lib/pay-link/parse";
import { fetchPayLink } from "@/lib/pay-link/service";
import { bindMatches } from "@/lib/pay-link/code";
import { normalizePairCode, pairingState, pairingTargetOf } from "@/lib/pay-link/pairing";
import { consumePairing, readPairingByCode } from "@/lib/pay-link/pairing-store";
import { applyPayLink } from "@/lib/pay-link/apply";
import type { ActorFacts } from "@/lib/pay-link/store";
import type { FactorFacts } from "@/lib/pay-link/factor";
import type { PayoutReason } from "@/lib/pay-link/payout-change-rules";

export type FinishOutcome =
  | { ok: true; applied: true; kind: "install" | "same" | "replace" }
  | { ok: true; applied: false; effectiveAt: Date }
  | { ok: true; applied: false; review: true; cooldownUntil: Date }
  | { ok: false; reason: string; status: number };

export async function finishPairing(input: {
  rawCode: string;
  /** Набранное руками; пусто — подтверждаем то, что предложил кошелёк. */
  rawLink: string;
  actor: ActorFacts;
  /** Кто применяет — вошедший человек. Чужой код ему не принадлежит. */
  byUserId: string;
  /** Второй фактор применяющего — в его сеансе (слайс IZ). */
  factor: FactorFacts;
  /** Почему меняют кошелёк — нужно, если ссылка другого магазина уйдёт на проверку. */
  reason?: PayoutReason;
  now?: Date;
}): Promise<FinishOutcome> {
  const code = normalizePairCode(input.rawCode);
  if (!code) return { ok: false, reason: "code_unknown", status: 404 };

  const row = await readPairingByCode(code);
  const state = pairingState(row, input.now ?? new Date());
  if (state === "unknown") return { ok: false, reason: "code_unknown", status: 404 };
  if (state === "used") return { ok: false, reason: "code_used", status: 409 };
  if (state === "expired") return { ok: false, reason: "code_expired", status: 410 };

  // Код живёт у учётной записи: применяющий обязан быть ею, и проверка **безусловна**.
  // Чужой и несуществующий код отвечают одинаково (правило DH).
  if (input.byUserId !== row!.userId) {
    return { ok: false, reason: "code_unknown", status: 404 };
  }

  const target = pairingTargetOf(row!);
  if (!target) return { ok: false, reason: "code_unknown", status: 404 };

  // Ссылка либо набрана руками, либо предложена кошельком. Разбор один на оба пути: форму
  // предложения перепроверяем, а не верим записи (приём `readPendingPayload` CC).
  const raw = input.rawLink.trim() ? input.rawLink : (row!.proposedLinkId ?? "");
  if (!raw) return { ok: false, reason: "no_proposal", status: 400 };
  const parsed = parsePayLinkInput(raw);
  if (!parsed.ok) return { ok: false, reason: "bad_link", status: 400 };

  const outcome = await fetchPayLink(parsed.linkId);
  if (outcome.kind === "missing") return { ok: false, reason: "link_missing", status: 404 };
  if (outcome.kind === "off") return { ok: false, reason: "link_off", status: 409 };
  if (outcome.kind === "later") return { ok: false, reason: "link_later", status: 503 };

  const applied = await applyPayLink({
    target,
    userId: row!.userId,
    linkId: parsed.linkId,
    info: outcome.info,
    // Доказательство — наш код в поле привязки ссылки (`bind`, С-8): здесь это код
    // сопряжения, тот самый, что человек видит на экране рядом с QR.
    codeOk: bindMatches(outcome.info.bind, row!.code),
    // Личность подтверждена выдачей кода: он выдан этому же сеансу не больше десяти минут
    // назад, то есть свежее четверти часа (`FRESH_LOGIN_MS`).
    freshLoginAt: row!.createdAt,
    actor: input.actor,
    factor: input.factor,
    reason: input.reason,
    now: input.now,
  });
  if (!applied.ok) return { ok: false, reason: applied.reason, status: 409 };

  // Код гасится **после** решения: промахнувшийся мимо правила иначе остался бы без кода
  // и ждал бы новый (правило AR о задаче капчи).
  await consumePairing(row!.id, {
    linkId: parsed.linkId,
    outcome: applied.applied ? applied.kind : "review" in applied ? "review" : "delayed",
    now: input.now,
  });

  if (applied.applied) return { ok: true, applied: true, kind: applied.kind };
  if ("review" in applied) return { ok: true, applied: false, review: true, cooldownUntil: applied.cooldownUntil };
  return { ok: true, applied: false, effectiveAt: applied.effectiveAt };
}
