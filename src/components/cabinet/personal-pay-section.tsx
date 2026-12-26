"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_BUTTON_QUIET } from "@/lib/admin-ui";
import { QrCodeSvg } from "@/components/qr-button";
import { intlLocale } from "@/lib/locales";
import {
  FactorGate,
  GUARD_ERRORS,
  LastDecided,
  LockedNote,
  PendingChangeCard,
  ReasonPicker,
  StopResume,
  type FactorView,
  type LastDecidedView,
  type PendingChangeView,
} from "@/components/cabinet/payout-guard";
import type { PayoutReason } from "@/lib/pay-link/payout-change-rules";
import {
  cancelPersonalPayoutChange,
  checkPersonalPayLink,
  dropPersonalPayLink,
  resumePersonalPayLink,
  issuePersonalPayCode,
  savePersonalPayLink,
  type PersonalPayPreview,
} from "@/app/actions/personal-pay";

/**
 * Личный приём платежей (слайс IA) — короткая дорога целиком на одном экране.
 *
 * Экран ничего не решает, он объясняет: права, код и свежесть входа проверяются **на
 * сервере** (действие вызывается и прямым запросом — дыра BA). Готовый код виджета из
 * чужого кабинета сюда как HTML не принимается вовсе: мы собираем его сами из номера
 * (правило CP о хранимом XSS).
 */
export const PERSONAL_PAY_ERRORS = new Set([
  "unauth", "csrf", "empty", "bad_link", "too_many_checks",
  "link_missing", "link_off", "link_later", "stale_login", "code_required", "same_link",
  "link_taken",
]);

export function PersonalPaySection({
  locale,
  csrf,
  cabinetHref,
  payUrl,
  snippet,
  current,
  loginFresh,
  reauthHref,
  factor,
  setupHref,
  pending,
  lastDecided,
}: {
  locale: string;
  csrf: string;
  /** Кабинет службы оплаты — там человек создаёт ссылку своим кошельком. */
  cabinetHref: string;
  /** Полный адрес страницы оплаты; пусто, когда ссылки ещё нет. */
  payUrl: string | null;
  snippet: string | null;
  current: {
    linkId: string;
    merchantId: string;
    merchantName: string;
    title: string | null;
    amount: string | null;
    unit: string;
    coinSymbol: string | null;
    checkedAt: string;
    disabled: boolean;
    hidden: boolean;
    /** Почему ссылка скрыта: `missing`, `merchant_mismatch` или `bind_lost` (С-8). */
    hiddenReason: string | null;
  } | null;
  loginFresh: boolean;
  reauthHref: string;
  /** Второй фактор (слайс IZ): без него кошелёк не подключить и не сменить. */
  factor: FactorView;
  setupHref: string;
  pending: PendingChangeView | null;
  lastDecided: LastDecidedView | null;
}) {
  const t = useTranslations("personalPay");
  const tg = useTranslations("payoutGuard");
  const [reason, setReason] = useState<PayoutReason | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [raw, setRaw] = useState("");
  const [preview, setPreview] = useState<PersonalPayPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmDrop, setConfirmDrop] = useState(false);
  const [busy, start] = useTransition();

  const when = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

  const money = (amount: string | null, unit: string, symbol: string | null) => {
    if (amount === null) return t("amountFree");
    return unit === "usd" ? `$${amount}` : `${amount} ${symbol ?? ""}`.trim();
  };

  // Своих слов у отказа может и не быть (новый код из будущей правки) — тогда общая
  // фраза, а не путь ключа на экране (болезнь BF).
  const fail = (reason: string) =>
    setError(
      GUARD_ERRORS.has(reason)
        ? tg(`error.${reason}`)
        : PERSONAL_PAY_ERRORS.has(reason)
          ? t(`error.${reason}`)
          : t("error.generic"),
    );

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };

  const onCode = () =>
    start(async () => {
      setError(null);
      const r = await issuePersonalPayCode(csrf);
      if (!r.ok) return fail(r.reason);
      setCode({ code: r.code, expiresAt: r.expiresAt });
    });

  const onCheck = () =>
    start(async () => {
      setError(null);
      setDone(null);
      setPreview(null);
      const r = await checkPersonalPayLink(raw, csrf);
      if (!r.ok) return fail(r.reason);
      setPreview(r);
      if (r.plan === "deny" && r.denyReason) fail(r.denyReason);
    });

  const onSave = () =>
    start(async () => {
      setError(null);
      const r = await savePersonalPayLink(raw, csrf, reason ?? undefined);
      if (!r.ok) return fail(r.reason);
      setPreview(null);
      setRaw("");
      setCode(null);
      setReason(null);
      setDone(r.kind === "review" ? tg("sentToReview") : t(r.kind === "install" ? "savedInstall" : "savedReplace"));
    });

  const onResume = () =>
    start(async () => {
      setError(null);
      const r = await resumePersonalPayLink(csrf);
      if (!r.ok) return fail(r.reason);
      setDone(tg("stop.resumed"));
    });

  const onCancelChange = () =>
    start(async () => {
      setError(null);
      const r = await cancelPersonalPayoutChange(csrf);
      if (!r.ok) return fail(r.reason);
      setDone(tg("pending.cancelled"));
    });

  const stopped = current?.hiddenReason === "owner_stopped";
  const factorOk = factor.enrolled && factor.fresh;

  const onDrop = () =>
    start(async () => {
      setError(null);
      const r = await dropPersonalPayLink(csrf);
      if (!r.ok) return fail(r.reason);
      setConfirmDrop(false);
      setDone(tg("stop.done"));
    });

  return (
    <div className="space-y-5">
      {/* Шаг 0 — кошелёк. Приложения пока нет ни в одном магазине, и кнопки честно
          неактивны: кнопка, за которой ничего нет, хуже её отсутствия (правило BI). */}
      <section className="rounded-[18px] border border-hairline bg-card p-4 space-y-3">
        <h2 className="text-[13px] uppercase tracking-[0.2em] text-muted">{t("wallet.title")}</h2>
        <p className="text-[13px] leading-snug text-muted">{t("wallet.hint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <span className={`${ADMIN_BUTTON_QUIET} cursor-default opacity-70`} aria-disabled="true">
            {t("wallet.appStore")}
          </span>
          <span className={`${ADMIN_BUTTON_QUIET} cursor-default opacity-70`} aria-disabled="true">
            {t("wallet.googlePlay")}
          </span>
        </div>
        <p className="text-[12.5px] leading-snug text-muted">{t("wallet.soon")}</p>
      </section>

      {current ? (
        <section className="rounded-[18px] border border-hairline bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[13px] uppercase tracking-[0.2em] text-muted">{t("currentTitle")}</h2>
            <span className="rounded-full border border-hairline px-2 py-1 text-[11px] text-muted">
              {current.hidden ? t("stateHidden") : current.disabled ? t("stateOff") : t("stateOn")}
            </span>
          </div>
          <div className="text-[15px] font-semibold">{current.merchantName}</div>
          <dl className="grid gap-1 text-[13px]">
            <div className="flex flex-wrap gap-2">
              <dt className="text-muted">{t("field.link")}</dt>
              <dd className="num">{current.linkId}</dd>
            </div>
            <div className="flex flex-wrap gap-2">
              <dt className="text-muted">{t("field.amount")}</dt>
              <dd className="num">{money(current.amount, current.unit, current.coinSymbol)}</dd>
            </div>
            <div className="flex flex-wrap gap-2">
              <dt className="text-muted">{t("field.checked")}</dt>
              <dd className="num">{when(current.checkedAt)}</dd>
            </div>
          </dl>

          {payUrl && !current.hidden ? (
            <div className="space-y-3">
              <div className="rounded-xl bg-bg-tint p-3">
                <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("share.linkTitle")}</p>
                <p className="num mt-1 break-all text-[12.5px]">{payUrl}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => copy(payUrl, "link")} className={ADMIN_BUTTON_SECONDARY}>
                    {copied === "link" ? t("copied") : t("copyLink")}
                  </button>
                  <a href={payUrl} target="_blank" rel="noopener noreferrer" className={ADMIN_BUTTON_QUIET}>
                    {t("openPayPage")}
                  </a>
                </div>
              </div>

              <div className="rounded-xl bg-bg-tint p-3">
                <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("share.qrTitle")}</p>
                <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("share.qrHint")}</p>
                <div className="mt-2">
                  <QrCodeSvg text={payUrl} label={t("share.qrTitle")} size={180} />
                </div>
              </div>

              {snippet ? (
                <div className="rounded-xl bg-bg-tint p-3">
                  <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("share.widgetTitle")}</p>
                  <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("share.widgetHint")}</p>
                  <pre className="num mt-2 overflow-x-auto rounded-lg border border-hairline bg-bg p-3 text-[12px] leading-relaxed">
{snippet}
                  </pre>
                  <button type="button" onClick={() => copy(snippet, "widget")} className={ADMIN_BUTTON_SECONDARY}>
                    {copied === "widget" ? t("copied") : t("copyWidget")}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          <LockedNote />

          {current.hidden && !stopped ? (
            <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] leading-snug text-red-300">
              {t(
                current.hiddenReason === "bind_lost"
                  ? "hiddenBindLost"
                  : current.hiddenReason === "merchant_mismatch"
                    ? "hiddenMismatch"
                    : "hiddenNote",
              )}
            </p>
          ) : null}
          {current.disabled ? (
            <p className="rounded-xl bg-bg-tint px-3 py-2 text-[12.5px] leading-snug text-muted">{t("disabledNote")}</p>
          ) : null}

          <StopResume
            stopped={stopped}
            busy={busy || !factorOk}
            confirm={confirmDrop}
            onAsk={() => setConfirmDrop(true)}
            onStop={onDrop}
            onResume={onResume}
          />
        </section>
      ) : null}

      <LastDecided last={lastDecided} />

      {pending ? (
        <PendingChangeCard locale={locale} pending={pending} busy={busy} onCancel={onCancelChange} />
      ) : null}

      <FactorGate factor={factor} setupHref={setupHref} reauthHref={reauthHref} />

      {/* Шаги подключения. Смена ссылки идёт теми же шагами, но другой магазин — через
          проверку (слайс IZ). Пока ждёт просьба или фактор не подтверждён, шагов нет:
          действие их всё равно отвергнет (правило BI). */}
      {pending || !factorOk ? null : (
      <section className="rounded-[18px] border border-hairline bg-card p-4 space-y-4">
        <h2 className="text-[13px] uppercase tracking-[0.2em] text-muted">
          {current ? t("replaceTitle") : t("connectTitle")}
        </h2>

        {!loginFresh ? (
          <div className="rounded-xl border border-accent/40 bg-accent/10 p-3 space-y-2">
            <p className="text-[13px] leading-snug">{t("staleLogin")}</p>
            <a href={reauthHref} className={ADMIN_BUTTON}>
              {t("reauth")}
            </a>
          </div>
        ) : null}

        <div className="space-y-2">
          <p className="text-[14px] font-semibold">{t("step1.title")}</p>
          <p className="text-[12.5px] leading-snug text-muted">{t("step1.hint")}</p>
          {code ? (
            <div className="rounded-xl bg-bg-tint p-3">
              <p className="num text-[22px] font-bold tracking-[0.18em]">{code.code}</p>
              <p className="mt-1 text-[12px] text-muted">{t("step1.until", { when: when(code.expiresAt) })}</p>
            </div>
          ) : null}
          <button type="button" onClick={onCode} disabled={busy} className={ADMIN_BUTTON_SECONDARY}>
            {code ? t("step1.again") : t("step1.cta")}
          </button>
        </div>

        <div className="space-y-2">
          <p className="text-[14px] font-semibold">{t("step2.title")}</p>
          <p className="text-[12.5px] leading-snug text-muted">{t("step2.hint")}</p>
          <a href={cabinetHref} target="_blank" rel="noopener noreferrer" className={ADMIN_BUTTON_SECONDARY}>
            {t("step2.cta")}
          </a>
        </div>

        <div className="space-y-2">
          <p className="text-[14px] font-semibold">{t("step3.title")}</p>
          <p className="text-[12.5px] leading-snug text-muted">{t("step3.hint")}</p>
          <input
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="pl_…"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="num h-12 w-full rounded-xl border border-hairline bg-bg px-3 text-[16px]"
          />
          <button type="button" onClick={onCheck} disabled={busy || raw.trim() === ""} className={ADMIN_BUTTON_SECONDARY}>
            {t("step3.check")}
          </button>
        </div>

        {preview && preview.plan !== "deny" ? (
          <div className="rounded-xl bg-bg-tint p-3 space-y-2">
            <p className="text-[13px] font-semibold">{preview.merchant}</p>
            <p className="num text-[12.5px] text-muted">{preview.linkId}</p>
            <p className="text-[12.5px] text-muted">
              {t("field.amount")}: {money(preview.amount, preview.unit, preview.coinSymbol)}
            </p>
            {preview.plan === "review" ? (
              <>
                <p className="rounded-xl border border-accent/30 bg-accent/5 px-3 py-2 text-[12.5px] leading-snug">
                  {tg("review.explain")}
                </p>
                <ReasonPicker value={reason} onChange={setReason} />
              </>
            ) : null}
            <button
              type="button"
              onClick={onSave}
              disabled={busy || (preview.plan === "review" && reason === null)}
              className={ADMIN_BUTTON}
            >
              {preview.plan === "install"
                ? t("confirmInstall")
                : preview.plan === "review"
                  ? tg("review.send")
                  : t("confirmReplace")}
            </button>
          </div>
        ) : null}

        {error ? (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] leading-snug text-red-300">
            {error}
          </p>
        ) : null}
        {done ? (
          <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[13px] leading-snug text-emerald-200">
            {done}
          </p>
        ) : null}

        <p className="text-[12px] leading-snug text-muted">{t("safetyNote")}</p>
      </section>
      )}
    </div>
  );
}
