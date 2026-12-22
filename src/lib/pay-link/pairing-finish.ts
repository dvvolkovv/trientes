/**
 * Завершение сопряжения (слайс ID): ядро, общее для двух дверей.
 *
 * Дверей две — приёмник `/api/wallet-pair/[code]`, в который стучит кошелёк, и страница
 * `/{locale}/w/[code]`, где человек с телефона доделывает то же самое руками, пока кошелёк
 * не научился. Решение и запись у них обязаны быть одни: вторая реализация разошлась бы с
 * первой (правило BI).
 */
import { parsePayLinkInput } from "@/lib/pay-link/parse";
import { fetchPayLink } from "@/lib/pay-link/service";
import { titleHasCode } from "@/lib/pay-link/code";
import { normalizePairCode, pairingState, pairingTargetOf } from "@/lib/pay-link/pairing";
import { consumePairing, readPairingByCode } from "@/lib/pay-link/pairing-store";
import { applyPayLink } from "@/lib/pay-link/apply";
import type { ActorFacts } from "@/lib/pay-link/store";

export type FinishOutcome =
  | { ok: true; applied: true; kind: "install" | "same" | "replace" }
  | { ok: true; applied: false; effectiveAt: Date }
  | { ok: false; reason: string; status: number };

export async function finishPairing(input: {
  rawCode: string;
  rawLink: string;
  actor: ActorFacts;
  /** Кто доделывает руками; `null` — кошелёк. Чужой код человеку не принадлежит. */
  byUserId?: string | null;
  now?: Date;
}): Promise<FinishOutcome> {
  const code = normalizePairCode(input.rawCode);
  if (!code) return { ok: false, reason: "code_unknown", status: 404 };

  const parsed = parsePayLinkInput(input.rawLink);
  if (!parsed.ok) return { ok: false, reason: "bad_link", status: 400 };

  const row = await readPairingByCode(code);
  const state = pairingState(row, input.now ?? new Date());
  if (state === "unknown") return { ok: false, reason: "code_unknown", status: 404 };
  if (state === "used") return { ok: false, reason: "code_used", status: 409 };
  if (state === "expired") return { ok: false, reason: "code_expired", status: 410 };

  // Код живёт у учётной записи: доделывающий руками обязан быть ею. Иначе перехвативший
  // код подключил бы свою ссылку к чужой учётной записи, и платежи ушли бы ему.
  if (input.byUserId && input.byUserId !== row!.userId) {
    return { ok: false, reason: "code_unknown", status: 404 };
  }

  const target = pairingTargetOf(row!);
  if (!target) return { ok: false, reason: "code_unknown", status: 404 };

  const outcome = await fetchPayLink(parsed.linkId);
  if (outcome.kind === "missing") return { ok: false, reason: "link_missing", status: 404 };
  if (outcome.kind === "off") return { ok: false, reason: "link_off", status: 409 };
  if (outcome.kind === "later") return { ok: false, reason: "link_later", status: 503 };

  const applied = await applyPayLink({
    target,
    userId: row!.userId,
    linkId: parsed.linkId,
    info: outcome.info,
    // Доказательство прежнее: наш код в названии ссылки — здесь это код сопряжения,
    // тот самый, что человек видит на экране рядом с QR.
    codeOk: titleHasCode(outcome.info.rawTitle, row!.code),
    // Личность подтверждена выдачей кода: своего сеанса у кошелька нет.
    freshLoginAt: row!.createdAt,
    actor: input.actor,
    now: input.now,
  });
  if (!applied.ok) return { ok: false, reason: applied.reason, status: 409 };

  // Код гасится **после** решения: промахнувшийся мимо правила иначе остался бы без кода
  // и ждал бы новый (правило AR о задаче капчи).
  await consumePairing(row!.id, {
    linkId: parsed.linkId,
    outcome: applied.applied ? applied.kind : "delayed",
    now: input.now,
  });

  return applied.applied
    ? { ok: true, applied: true, kind: applied.kind }
    : { ok: true, applied: false, effectiveAt: applied.effectiveAt };
}
