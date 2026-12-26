/**
 * Смена кошелька приёма платежей через проверку (слайс IZ) — чистые правила.
 *
 * Подключённый кошелёк заперт: ссылка **другого магазина** (то есть другой кошелёк
 * получателя) не встаёт сама — ни сразу (личная дорога IA), ни через сутки (предприятие
 * CP). Просьба лежит, пока не пройдут сутки на отмену и проверка человеком Trientes с
 * двумя подписями. Всё это время деньги идут на прежний кошелёк.
 */

/** Сутки владельцу заметить сигнал на прежних каналах и отменить просьбу. */
export const PAYOUT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** Окно «недавно»: смена почты, вход кодом восстановления, свежий фактор — высокий риск. */
export const PAYOUT_RISK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const PAYOUT_REASONS = ["NEW_PHONE", "OTHER_SHOP", "STOLEN", "OTHER"] as const;
export type PayoutReason = (typeof PAYOUT_REASONS)[number];

export function parsePayoutReason(raw: unknown): PayoutReason | null {
  return typeof raw === "string" && (PAYOUT_REASONS as readonly string[]).includes(raw)
    ? (raw as PayoutReason)
    : null;
}

export type RiskFacts = {
  /** Когда менялся канал связи (почта, Telegram). */
  contactChangedAt: Date | null;
  /** Когда последний раз входили кодом восстановления вместо кода из приложения. */
  recoveryUsedAt: Date | null;
  /** Когда заведён второй фактор. */
  factorSince: Date | null;
};

/**
 * Высокий риск — если в последние семь дней случилось то, что делает захватчик: сменил
 * почту, вошёл кодом восстановления, только что завёл фактор на свой телефон. Заявка от
 * этого не отвергается (человек законно меняет телефон), но проверяющий видит причину.
 */
export function payoutRisk(f: RiskFacts, now: Date): { level: "NORMAL" | "HIGH"; why: string[] } {
  const recent = (at: Date | null) => at !== null && now.getTime() - at.getTime() < PAYOUT_RISK_WINDOW_MS;
  const why: string[] = [];
  if (recent(f.contactChangedAt)) why.push("contact_changed");
  if (recent(f.recoveryUsedAt)) why.push("recovery_code_used");
  if (recent(f.factorSince)) why.push("factor_new");
  return { level: why.length > 0 ? "HIGH" : "NORMAL", why };
}

/** Раньше этого мига одобрить нельзя — правило стоит в калитке второй подписи. */
export function cooldownPassed(cooldownUntil: Date | null | undefined, now: Date): boolean {
  return !cooldownUntil || cooldownUntil.getTime() <= now.getTime();
}

/** Остановка приёма владельцем: своя пометка скрытия, которую суточная проверка не снимает. */
export const OWNER_STOPPED = "owner_stopped";
