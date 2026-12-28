import { bindMatches } from "@/lib/pay-link/code";
import type { LinkOutcome } from "@/lib/pay-link/service";

/**
 * Что показать на экране подтверждения о ссылке, которую прислал кошелёк (условие С-1′
 * координатора DEX, 28.12.2026).
 *
 * Имя магазина, номер `m_…` и название ссылки берутся **только** из ответа службы оплаты,
 * а не из того, что прислал кошелёк: кошелёк присылает лишь номер `pl_…`, и всё, что
 * человек читает перед нажатием, подтверждено службой. Нет подтверждённого ответа —
 * нечего подтверждать, и кнопки нет: человек не должен соглашаться вслепую (правило BI).
 */
export type ProposalView =
  | { kind: "ok"; merchant: string; merchantId: string; title: string; unit: string }
  | { kind: "no_code" } // кода нет в поле bind — подтверждение всё равно отвергнется
  | { kind: "missing" }
  | { kind: "off" }
  | { kind: "later" };

export function proposalView(outcome: LinkOutcome, code: string): ProposalView {
  if (outcome.kind === "missing") return { kind: "missing" };
  if (outcome.kind === "off") return { kind: "off" };
  if (outcome.kind !== "ok") return { kind: "later" };
  const { info } = outcome;
  if (!bindMatches(info.bind, code)) return { kind: "no_code" };
  return {
    kind: "ok",
    merchant: info.merchant,
    merchantId: info.merchantId,
    title: info.title,
    unit: info.unit === "coin" ? (info.coinSymbol ?? "coin") : "USD",
  };
}
