"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { finishWalletPairing } from "@/app/actions/wallet-pair";
import { GUARD_ERRORS, ReasonPicker } from "@/components/cabinet/payout-guard";
import type { PayoutReason } from "@/lib/pay-link/payout-change-rules";

/**
 * Применить платёжную ссылку (слайс ID, починка IG) — **единственная** дверь, где она
 * действительно подключается.
 *
 * Два пути и одно правило: подтвердить то, что предложил кошелёк, или набрать номер руками.
 * Проверяет сервер: код вписан в название ссылки, а сам код принадлежит вошедшему — у
 * приёмника кошелька своего сеанса нет, и применять по подсмотренному коду нельзя.
 */
export function WalletPairFinish({
  code,
  proposed,
  csrf,
  cabinetHref,
  doneHref,
}: {
  code: string;
  /** Что прислал кошелёк; `null` — он ещё не приходил. */
  proposed: string | null;
  csrf: string;
  cabinetHref: string;
  doneHref: string;
}) {
  const t = useTranslations("walletPair");
  const router = useRouter();
  const [raw, setRaw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, start] = useTransition();
  const tg = useTranslations("payoutGuard");
  // Ссылка другого магазина уходит на проверку (слайс IZ): сервер просит причину, и мы
  // спрашиваем её здесь, не теряя набранного.
  const [askReason, setAskReason] = useState<string | null>(null);
  const [reason, setReason] = useState<PayoutReason | null>(null);

  // Пустая строка означает «подтверждаю предложенное»: выбор ссылки — одно правило на
  // сервере, и второй его копии в браузере нет (урок BX).
  const onSave = (link = raw, why?: PayoutReason) =>
    start(async () => {
      setError(null);
      const r = await finishWalletPairing(csrf, code, link, why);
      if (!r.ok) {
        if (r.reason === "reason_required") {
          setAskReason(link);
          return;
        }
        setError(
          GUARD_ERRORS.has(r.reason)
            ? tg(`error.${r.reason}`)
            : t.has(`error.${r.reason}`)
              ? t(`error.${r.reason}`)
              : t("error.generic"),
        );
        return;
      }
      setAskReason(null);
      setDone(r.applied ? t("done.title") : r.review ? tg("sentToReview") : t("page.delayed"));
      router.refresh();
    });

  if (askReason !== null && !done) {
    return (
      <div className="mt-4 grid gap-3 rounded-2xl border border-accent/40 bg-card p-4">
        <p className="text-[13px] leading-snug">{tg("review.explain")}</p>
        <ReasonPicker value={reason} onChange={setReason} />
        <button
          type="button"
          className={ADMIN_BUTTON}
          disabled={busy || reason === null}
          onClick={() => onSave(askReason, reason ?? undefined)}
        >
          {tg("review.send")}
        </button>
        {error ? <p className="text-[13px] text-down">{error}</p> : null}
      </div>
    );
  }

  if (done) {
    return (
      <div className="mt-4 rounded-2xl border border-hairline bg-card p-4">
        <p className="text-[15px] font-bold">{done}</p>
        <a href={doneHref} className={`${ADMIN_BUTTON} mt-3`}>
          {t("page.toPanel")}
        </a>
      </div>
    );
  }

  return (
    <div className="mt-4 grid gap-3">
      {proposed ? (
        <div className="rounded-2xl border border-accent/40 bg-accent/5 p-4">
          <p className="text-[15px] font-bold">{t("proposal.title")}</p>
          <p className="mt-1 text-[13px] leading-snug text-muted">{t("proposal.leadHere")}</p>
          <p className="num mt-2 break-all text-[13px] font-semibold">{proposed}</p>
          <button type="button" className={`${ADMIN_BUTTON} mt-3`} onClick={() => onSave("")} disabled={busy}>
            {busy ? t("page.saving") : t("proposal.confirm")}
          </button>
          {error ? <p className="mt-3 text-[13px] text-down">{error}</p> : null}
        </div>
      ) : null}

      <div className="rounded-2xl border border-hairline bg-card p-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">{t("page.codeLabel")}</p>
        <p className="num mt-1 text-[22px] font-bold tracking-[0.12em]">{code}</p>
        <button
          type="button"
          className={`${ADMIN_BUTTON_SECONDARY} mt-3`}
          onClick={() => {
            void navigator.clipboard.writeText(code).then(
              () => setCopied(true),
              () => setCopied(false),
            );
            window.setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? t("copied") : t("page.copyCode")}
        </button>
        <ol className="mt-3 grid gap-2 text-[13px] leading-snug">
          <li>{t("page.step1")}</li>
          <li>{t("page.step2")}</li>
          <li>{t("page.step3")}</li>
        </ol>
        <a href={cabinetHref} target="_blank" rel="noopener noreferrer" className={`${ADMIN_BUTTON_SECONDARY} mt-3`}>
          {t("page.openCabinet")}
        </a>
      </div>

      <div className="rounded-2xl border border-hairline bg-card p-4">
        <label className="block text-[13px] font-semibold" htmlFor="pair-link">
          {t("page.linkLabel")}
        </label>
        <input
          id="pair-link"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder="pl_XXXXXXXXXXX"
          className="num mt-2 w-full rounded-xl border border-hairline bg-bg px-3 py-3 text-[16px]"
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className={`${ADMIN_BUTTON} mt-3`}
          onClick={() => onSave()}
          disabled={busy || raw.trim() === ""}
        >
          {busy ? t("page.saving") : t("page.connect")}
        </button>
        {error ? <p className="mt-3 text-[13px] text-down">{error}</p> : null}
      </div>
    </div>
  );
}
