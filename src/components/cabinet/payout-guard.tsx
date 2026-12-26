"use client";

/**
 * Защита кошелька приёма платежей (слайс IZ) — куски экрана, общие личной дороге и
 * предприятию. Решает сервер: здесь только объяснение и кнопки, которые действие примет.
 * Вторая копия этих блоков в двух экранах разошлась бы с первой (урок BX).
 */
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { intlLocale } from "@/lib/locales";
import { PAYOUT_REASONS, type PayoutReason } from "@/lib/pay-link/payout-change-rules";

export type FactorView = { enrolled: boolean; fresh: boolean };
export type PendingChangeView = {
  merchantName: string;
  linkId: string;
  fromMerchantName: string;
  cooldownUntil: string;
  createdAt: string;
  risk: string;
};
export type LastDecidedView = { status: string; merchantName: string; note: string | null };

/** Отказы защиты: их слова живут здесь, а не в каждом экране. */
export const GUARD_ERRORS = new Set(["mfa_required", "mfa_stale", "change_pending", "reason_required"]);

/** Блок «сначала второй фактор» / «подтвердите кодом»; `null` — фактор в порядке. */
export function FactorGate({
  factor,
  setupHref,
  reauthHref,
}: {
  factor: FactorView;
  setupHref: string;
  reauthHref: string;
}) {
  const t = useTranslations("payoutGuard");
  if (factor.enrolled && factor.fresh) return null;
  return (
    <section className="rounded-[18px] border border-accent/40 bg-accent/10 p-4 space-y-2" data-testid="factor-gate">
      <h2 className="text-[15px] font-semibold">
        {factor.enrolled ? t("factor.staleTitle") : t("factor.setupTitle")}
      </h2>
      <p className="text-[13px] leading-snug">{factor.enrolled ? t("factor.staleBody") : t("factor.setupBody")}</p>
      <a href={factor.enrolled ? reauthHref : setupHref} className={ADMIN_BUTTON}>
        {factor.enrolled ? t("factor.staleCta") : t("factor.setupCta")}
      </a>
    </section>
  );
}

/** Метка «кошелёк заперт» у подключённой ссылки. */
export function LockedNote() {
  const t = useTranslations("payoutGuard");
  return (
    <div className="rounded-xl border border-accent/30 bg-accent/5 px-3 py-2">
      <p className="text-[12.5px] font-semibold">🔒 {t("locked.title")}</p>
      <p className="text-[12.5px] leading-snug text-muted">{t("locked.body")}</p>
    </div>
  );
}

/** Остановить / вернуть приём. Решение — сервер; кнопка одна по состоянию. */
export function StopResume({
  stopped,
  busy,
  confirm,
  onAsk,
  onStop,
  onResume,
}: {
  stopped: boolean;
  busy: boolean;
  confirm: boolean;
  onAsk: () => void;
  onStop: () => void;
  onResume: () => void;
}) {
  const t = useTranslations("payoutGuard");
  if (stopped) {
    return (
      <div className="space-y-2">
        <p className="rounded-xl bg-bg-tint px-3 py-2 text-[12.5px] leading-snug">{t("stop.stoppedNote")}</p>
        <button type="button" onClick={onResume} disabled={busy} className={ADMIN_BUTTON}>
          {t("stop.resume")}
        </button>
      </div>
    );
  }
  return confirm ? (
    <div className="space-y-2">
      <p className="text-[12.5px] leading-snug text-muted">{t("stop.confirm")}</p>
      <button type="button" onClick={onStop} disabled={busy} className={ADMIN_BUTTON}>
        {t("stop.yes")}
      </button>
    </div>
  ) : (
    <div className="space-y-1">
      <button type="button" onClick={onAsk} disabled={busy} className={ADMIN_BUTTON_SECONDARY}>
        {t("stop.cta")}
      </button>
      <p className="text-[12px] leading-snug text-muted">{t("stop.hint")}</p>
    </div>
  );
}

/** Ждущая просьба о смене: путь целиком и кнопка отмены. */
export function PendingChangeCard({
  locale,
  pending,
  busy,
  onCancel,
}: {
  locale: string;
  pending: PendingChangeView;
  busy: boolean;
  onCancel: () => void;
}) {
  const t = useTranslations("payoutGuard");
  const when = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const cooled = new Date(pending.cooldownUntil).getTime() <= Date.now();
  const steps: { done: boolean; now: boolean; text: string; hint?: string }[] = [
    { done: true, now: false, text: t("pending.stepAsked"), hint: when(pending.createdAt) },
    { done: true, now: false, text: t("pending.stepSignal") },
    { done: cooled, now: !cooled, text: t("pending.stepCooldown"), hint: t("pending.until", { when: when(pending.cooldownUntil) }) },
    { done: false, now: cooled, text: t("pending.stepReview") },
    { done: false, now: false, text: t("pending.stepApply") },
  ];
  return (
    <section className="rounded-[18px] border border-accent/40 bg-card p-4 space-y-3" data-testid="payout-pending">
      <h2 className="text-[15px] font-semibold">{t("pending.title")}</h2>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                s.done ? "bg-up text-bg" : s.now ? "bg-accent text-bg" : "bg-bg-tint text-muted"
              }`}
            >
              {s.done ? "✓" : i + 1}
            </span>
            <div className="min-w-0">
              <p className="text-[13px]">{s.text}</p>
              {s.hint ? <p className="text-[12px] text-muted">{s.hint}</p> : null}
            </div>
          </li>
        ))}
      </ol>
      <dl className="grid gap-1 rounded-xl bg-bg-tint p-3 text-[13px]">
        <div className="flex flex-wrap gap-2">
          <dt className="text-muted">{t("pending.now")}</dt>
          <dd>{pending.fromMerchantName}</dd>
        </div>
        <div className="flex flex-wrap gap-2">
          <dt className="text-muted">{t("pending.next")}</dt>
          <dd className="min-w-0 break-all">
            {pending.merchantName} · <span className="num">{pending.linkId}</span>
          </dd>
        </div>
      </dl>
      <p className="text-[12.5px] leading-snug text-muted">{t("pending.oldWorks")}</p>
      <button type="button" onClick={onCancel} disabled={busy} className={ADMIN_BUTTON}>
        {t("pending.cancel")}
      </button>
    </section>
  );
}

/** Исход последней просьбы: одобрено, отклонено с причиной, отменено. */
export function LastDecided({ last }: { last: LastDecidedView | null }) {
  const t = useTranslations("payoutGuard");
  if (!last) return null;
  const key = last.status === "APPROVED" ? "approved" : last.status === "REJECTED" ? "rejected" : "cancelled";
  return (
    <p className="rounded-xl bg-bg-tint px-3 py-2 text-[12.5px] leading-snug">
      {t(`last.${key}`, { merchant: last.merchantName })}
      {last.status === "REJECTED" && last.note ? ` ${t("last.reason", { reason: last.note })}` : null}
    </p>
  );
}

/** Почему меняют кошелёк — плитками, а не списком (правило AN). */
export function ReasonPicker({
  value,
  onChange,
}: {
  value: PayoutReason | null;
  onChange: (r: PayoutReason) => void;
}) {
  const t = useTranslations("payoutGuard");
  return (
    <div className="space-y-2">
      <p className="text-[13px] font-semibold">{t("reason.title")}</p>
      <div className="flex flex-wrap gap-2">
        {PAYOUT_REASONS.map((r) => {
          const look = adminChoiceLook(null, value === r);
          return (
            <button
              key={r}
              type="button"
              onClick={() => onChange(r)}
              aria-pressed={value === r}
              style={look.style}
              className={`${ADMIN_PILL} ${look.className}`}
            >
              {t(`reason.${r}`)}
            </button>
          );
        })}
      </div>
      <p className="text-[12px] leading-snug text-muted">{t("reason.hint")}</p>
    </div>
  );
}
