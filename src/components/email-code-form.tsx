"use client";

// Вход и регистрация кодом из письма (слайс IM). Один экран на оба случая:
// человек называет почту, получает шесть цифр и набирает их здесь же. Есть
// учётка с этим ящиком — входит в неё, нет — заводится новая.
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { MarkCaptcha, type CaptchaSolution } from "@/components/captcha/mark-captcha";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { EMAIL_CODE_RESEND_MS, suggestUsernameFromEmail } from "@/lib/email-code-shared";

const fieldCls =
  "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm placeholder:text-muted focus:ring-1 focus:ring-accent outline-none";

export function EmailCodeForm({
  locale,
  next,
  goal,
  mode,
}: {
  locale: string;
  next?: string;
  goal?: string | null;
  /** На странице регистрации предлагаем ник, на странице входа — нет. */
  mode: "register" | "login";
}) {
  const t = useTranslations("emailCode");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  // Ник подставляется из почты, пока человек его не тронул руками.
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<CaptchaSolution | null>(null);
  const [captchaAttempt, setCaptchaAttempt] = useState(0);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!sentTo) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sentTo]);

  const errorText = (c: string) => (t.has(`errors.${c}`) ? t(`errors.${c}`) : t("errors.unknown_error"));

  function requestCode() {
    setError(null);
    start(async () => {
      const res = await fetch("/api/auth/email-code/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          username: mode === "register" && username ? username : undefined,
          locale,
          captcha,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setSentTo(email.trim().toLowerCase());
        setSentAt(Date.now());
        setNow(Date.now());
        setCode("");
        return;
      }
      const c = data.error ?? "unknown_error";
      // Задача капчи одноразовая: после любого отказа берём новую.
      setCaptcha(null);
      setCaptchaAttempt((n) => n + 1);
      setError(c);
    });
  }

  function verify(value: string) {
    if (!sentTo) return;
    setError(null);
    start(async () => {
      const res = await fetch("/api/auth/email-code/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: sentTo, code: value, locale, next, goal: goal ?? undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; redirect?: string; error?: string };
      if (res.ok && data.redirect) {
        router.push(data.redirect);
        router.refresh();
        return;
      }
      setError(data.error ?? "unknown_error");
    });
  }

  if (sentTo) {
    const waitLeft = Math.max(0, Math.ceil((sentAt + EMAIL_CODE_RESEND_MS - now) / 1000));
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          verify(code);
        }}
      >
        <p className="text-sm text-muted">{t("sentTo")}</p>
        <p className="num text-sm break-all">{sentTo}</p>
        <p className="text-sm text-muted">{t("validFor")}</p>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] uppercase tracking-[0.15em] text-muted">{t("codeLabel")}</span>
          <input
            className={`${fieldCls} num text-center text-[22px] tracking-[0.4em]`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            autoFocus
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 6);
              setCode(v);
              if (v.length === 6) verify(v);
            }}
          />
        </label>
        {error ? <p className="text-sm text-red-500">{errorText(error)}</p> : null}
        <button type="submit" disabled={pending || code.length !== 6} className={ADMIN_BUTTON}>
          {pending ? t("checking") : t("confirm")}
        </button>
        <button
          type="button"
          className={ADMIN_BUTTON_SECONDARY}
          disabled={pending}
          onClick={() => {
            setSentTo(null);
            setError(null);
            setCaptcha(null);
            setCaptchaAttempt((n) => n + 1);
          }}
        >
          {waitLeft > 0 ? t("changeEmailWait", { seconds: waitLeft }) : t("changeEmail")}
        </button>
      </form>
    );
  }

  const blocker = !email.includes("@") ? t("needEmail") : !captcha ? t("needCaptcha") : null;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocker) requestCode();
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-[12px] uppercase tracking-[0.15em] text-muted">{t("emailLabel")}</span>
        <input
          className={fieldCls}
          type="email"
          autoComplete="email"
          value={email}
          required
          onChange={(e) => {
            setEmail(e.target.value);
            if (!usernameTouched && e.target.value.includes("@")) {
              setUsername(suggestUsernameFromEmail(e.target.value.trim().toLowerCase()));
            }
          }}
        />
      </label>
      {mode === "register" ? (
        <label className="flex flex-col gap-1">
          <span className="text-[12px] uppercase tracking-[0.15em] text-muted">{t("usernameLabel")}</span>
          <input
            className={fieldCls}
            autoComplete="username"
            value={username}
            maxLength={32}
            onChange={(e) => {
              setUsernameTouched(true);
              setUsername(e.target.value);
            }}
          />
          <span className="text-xs text-muted">{t("usernameHint")}</span>
        </label>
      ) : null}
      <MarkCaptcha key={captchaAttempt} onSolved={setCaptcha} />
      {error ? <p className="text-sm text-red-500">{errorText(error)}</p> : null}
      <button type="submit" disabled={pending || blocker !== null} className={ADMIN_BUTTON}>
        {pending ? t("sending") : t("getCode")}
      </button>
      {blocker ? <p className="text-xs text-muted text-center">{blocker}</p> : null}
      <p className="text-xs text-muted text-center">{t("oneDoor")}</p>
    </form>
  );
}
