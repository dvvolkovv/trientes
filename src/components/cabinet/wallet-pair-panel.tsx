"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_BUTTON_QUIET } from "@/lib/admin-ui";
import { QrCodeSvg } from "@/components/qr-button";
import { intlLocale } from "@/lib/locales";
import {
  pollWalletPairing,
  startWalletPairing,
  type PairTargetInput,
} from "@/app/actions/wallet-pair";

/**
 * Подключение кошелька по QR (слайс ID).
 *
 * Экран ничего не решает: свежесть входа, права и срок кода проверяет сервер (действие
 * зовут и прямым запросом — дыра BA). Опрос идёт **своей выборкой**, а не
 * `router.refresh()` в тике: тот сбрасывает кэш роутера и даёт шторм префетчей (GA, GB);
 * страницу перерисовываем один раз, когда кошелёк пришёл.
 */
const POLL_MS = 3000;

type Live = { code: string; url: string; expiresAt: string; proposed?: string };

export function WalletPairPanel({
  locale,
  csrf,
  target,
  initial,
}: {
  locale: string;
  csrf: string;
  target: PairTargetInput;
  initial: Live | null;
}) {
  const t = useTranslations("walletPair");
  const router = useRouter();
  const [live, setLive] = useState<Live | null>(initial);
  const [state, setState] = useState<"idle" | "waiting" | "done" | "expired">(
    initial ? "waiting" : "idle",
  );
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, start] = useTransition();

  const fail = (reason: string) => setError(t.has(`error.${reason}`) ? t(`error.${reason}`) : t("error.generic"));

  const onStart = () =>
    start(async () => {
      setError(null);
      const r = await startWalletPairing(csrf, target);
      if (!r.ok) return fail(r.reason);
      setLive({ code: r.code, url: r.url, expiresAt: r.expiresAt });
      setState("waiting");
    });

  const poll = useCallback(async () => {
    const r = await pollWalletPairing(target);
    if (!r.ok) return;
    if (r.state === "done") {
      setState("done");
      return;
    }
    if (r.state === "expired") {
      setState("expired");
      setLive(null);
      return;
    }
    if (r.state === "live")
      setLive({ code: r.code, url: r.url, expiresAt: r.expiresAt, proposed: r.proposed });
    if (r.state === "none") setState("idle");
  }, [target]);

  useEffect(() => {
    if (state !== "waiting") return;
    const tick = () => {
      // Молчим, пока вкладка не видна: опрос в фоне — чужой счёт (приём BP).
      if (document.visibilityState === "visible") void poll();
    };
    const id = window.setInterval(tick, POLL_MS);
    return () => window.clearInterval(id);
  }, [poll, state]);

  // Перерисовка — **один раз** на смену состояния, а не в тике опроса: `router.refresh()`
  // внутри интервала сбрасывает кэш роутера и даёт шторм префетчей (починки GA и GB).
  useEffect(() => {
    if (state === "done") router.refresh();
  }, [router, state]);

  const when = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { timeStyle: "short" }).format(new Date(iso));

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  if (state === "done") {
    return (
      <div className="rounded-2xl border border-hairline bg-card p-4">
        <p className="text-[15px] font-bold">{t("done.title")}</p>
        <p className="mt-1 text-[13px] leading-snug text-muted">{t("done.hint")}</p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-hairline bg-card p-4">
      <p className="text-[15px] font-bold">{t("title")}</p>
      <p className="mt-1 text-[13px] leading-snug text-muted">{t("lead")}</p>

      {state === "waiting" && live?.proposed ? (
        /*
         * Кошелёк прислал ссылку и ждёт подтверждения. Показываем это **вместо** QR: QR уже
         * отсканирован, и держать его на экране значило бы звать сканировать снова.
         */
        <div className="mt-4 rounded-2xl border border-accent/40 bg-accent/5 p-4">
          <p className="text-[15px] font-bold">{t("proposal.title")}</p>
          <p className="mt-1 text-[13px] leading-snug text-muted">{t("proposal.lead")}</p>
          <p className="num mt-2 break-all text-[13px] font-semibold">{live.proposed}</p>
          <a className={`${ADMIN_BUTTON} mt-3`} href={`/${locale}/w/${live.code}`}>
            {t("proposal.confirm")}
          </a>
        </div>
      ) : state === "waiting" && live ? (
        <>
          <div className="mt-4 flex justify-center">
            <div className="rounded-2xl bg-white p-3">
              <QrCodeSvg text={live.url} label={t("qrLabel")} size={200} />
            </div>
          </div>

          <p className="mt-3 text-center text-[13px] text-muted">{t("aim")}</p>

          <div className="mt-4 grid gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted">{t("orPaste")}</p>
            <p className="num break-all text-[13px]">{live.url}</p>
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => void copy(live.url)}>
              {copied ? t("copied") : t("copy")}
            </button>
          </div>

          <ol className="mt-4 grid gap-2 text-[13px] leading-snug">
            <li>{t("step1")}</li>
            <li>{t("step2")}</li>
            <li>{t("step3", { code: live.code })}</li>
          </ol>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted">
            <span>{t("waiting")}</span>
            <span className="num">{t("until", { time: when(live.expiresAt) })}</span>
          </div>

          <p className="mt-3 border-s-2 border-accent ps-3 text-[12.5px] leading-snug text-muted">
            {t("warning")}
          </p>

          <button type="button" className={`${ADMIN_BUTTON_QUIET} mt-3`} onClick={onStart} disabled={busy}>
            {t("another")}
          </button>
        </>
      ) : (
        <>
          {state === "expired" ? (
            <p className="mt-3 text-[13px] leading-snug text-muted">{t("expired")}</p>
          ) : null}
          <button type="button" className={`${ADMIN_BUTTON} mt-4`} onClick={onStart} disabled={busy}>
            {busy ? t("starting") : t("start")}
          </button>
        </>
      )}

      {error ? <p className="mt-3 text-[13px] text-down">{error}</p> : null}
    </div>
  );
}
