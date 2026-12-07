"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { MarkCaptcha, type CaptchaSolution } from "@/components/captcha/mark-captcha";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { coveredMediaPath } from "@/lib/media/rights";

const BASES = ["OWN_PHOTO", "OWN_VIDEO", "OWN_AUDIO", "TRADEMARK", "OTHER"] as const;

const INPUT = "w-full rounded-md border border-hairline bg-card px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

/**
 * Форма жалобы правообладателя (ТЗ ядра 12.7, слайс EK).
 *
 * Адрес материала — поле, а не скрытое значение: ссылку правообладатель берёт из самой
 * страницы («скопировать адрес изображения»), а пришедший по нашей ссылке видит её
 * подставленной и **видит сам кадр** — он заявляет права на то, что показано, а не на
 * строку.
 */
export function MediaClaimForm({ initialPath }: { initialPath: string }) {
  const t = useTranslations("mediaClaim");
  const [path, setPath] = useState(initialPath);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [org, setOrg] = useState("");
  const [basis, setBasis] = useState<(typeof BASES)[number]>("OWN_PHOTO");
  const [statement, setStatement] = useState("");
  const [signature, setSignature] = useState("");
  const [declaration, setDeclaration] = useState(false);
  const [captcha, setCaptcha] = useState<CaptchaSolution | null>(null);
  const [captchaAttempt, setCaptchaAttempt] = useState(0);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("failed");

  const normalized = coveredMediaPath(path);
  const isImage = normalized !== null && /\.(png|jpe?g|webp)$/i.test(normalized);

  async function send() {
    setState("sending");
    try {
      const res = await fetch("/api/media-claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, name, email, org, basis, statement, signature, declaration, captcha }),
      });
      if (res.ok) {
        setState("sent");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      const code = data.error ?? "failed";
      if (code.startsWith("captcha_")) setCaptchaAttempt((n) => n + 1);
      setError(code);
      setState("error");
    } catch {
      setError("failed");
      setState("error");
    }
  }

  if (state === "sent") {
    return (
      <div className="space-y-2 rounded-[14px] border border-hairline bg-card p-4">
        <p className="text-[15px] font-semibold">{t("sentTitle")}</p>
        <p className="text-[13px] text-muted">{t("sentBody")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <label className="block space-y-1">
        <span className={LABEL}>{t("field.path")}</span>
        <input value={path} onChange={(e) => setPath(e.target.value)} className={INPUT} />
        <span className="block text-[11px] text-muted">{t("pathHint")}</span>
      </label>

      {normalized && isImage ? (
        <div className="space-y-1">
          <span className={LABEL}>{t("preview")}</span>
          {/* Свой файл, отдаёт nginx — обычный <img>, как во всех медиа проекта. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={normalized}
            alt=""
            className="max-h-48 rounded-[12px] border border-hairline object-contain"
          />
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.name")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.email")}</span>
          <input value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} inputMode="email" />
        </label>
      </div>

      <label className="block space-y-1">
        <span className={LABEL}>{t("field.org")}</span>
        <input value={org} onChange={(e) => setOrg(e.target.value)} className={INPUT} />
      </label>

      <div className="space-y-2">
        <span className={LABEL}>{t("field.basis")}</span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {BASES.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBasis(b)}
              aria-pressed={basis === b}
              className={`${CARD_ACTION} ${basis === b ? "border-accent" : ""}`}
            >
              {t(`basis.${b}`)}
            </button>
          ))}
        </div>
      </div>

      <label className="block space-y-1">
        <span className={LABEL}>{t("field.statement")}</span>
        <textarea
          value={statement}
          onChange={(e) => setStatement(e.target.value)}
          rows={5}
          className={INPUT}
        />
        <span className="block text-[11px] text-muted">{t("statementHint")}</span>
      </label>

      <label className="flex items-start gap-2 rounded-[12px] border border-hairline bg-subtle/40 p-3 text-[12.5px] leading-snug">
        <input
          type="checkbox"
          checked={declaration}
          onChange={(e) => setDeclaration(e.target.checked)}
          className="mt-[2px] h-5 w-5 shrink-0"
        />
        <span>{t("declaration")}</span>
      </label>

      <label className="block space-y-1">
        <span className={LABEL}>{t("field.signature")}</span>
        <input value={signature} onChange={(e) => setSignature(e.target.value)} className={INPUT} />
      </label>

      <MarkCaptcha key={captchaAttempt} onSolved={setCaptcha} />

      <button
        type="button"
        onClick={() => void send()}
        disabled={state === "sending"}
        className={`${CARD_ACTION} font-semibold`}
      >
        {state === "sending" ? t("sending") : t("send")}
      </button>

      {state === "error" ? (
        <p className="text-[13px] font-semibold text-down">{t(`err.${error}`)}</p>
      ) : null}

      <p className="text-[11.5px] text-muted">{t("noReply")}</p>
    </div>
  );
}
