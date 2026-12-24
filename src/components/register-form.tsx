"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { MarkCaptcha, type CaptchaSolution } from "@/components/captcha/mark-captcha";

const fieldCls =
  "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm placeholder:text-muted focus:ring-1 focus:ring-accent outline-none";

export function RegisterForm({ locale, next, goal }: { locale: string; next?: string; goal?: string | null }) {
  const t = useTranslations("register");
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<CaptchaSolution | null>(null);
  // Отказ по капче гасит задачу: ключ меняется — лист берёт новую.
  const [captchaAttempt, setCaptchaAttempt] = useState(0);
  const [pending, start] = useTransition();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await fetch("/api/auth/password/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username,
              password,
              email: email || undefined,
              locale,
              next,
              goal: goal ?? undefined,
              captcha,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean; redirect?: string; error?: string };
          if (res.ok && data.redirect) {
            router.push(data.redirect);
            router.refresh();
            return;
          }
          const code = data.error ?? "unknown_error";
          if (code.startsWith("captcha_")) setCaptchaAttempt((n) => n + 1);
          setError(code);
        });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-[12px] uppercase tracking-[0.15em] text-muted">{t("username")}</span>
        <input
          className={fieldCls}
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          minLength={3}
          maxLength={32}
          pattern="[A-Za-z0-9_]+"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[12px] uppercase tracking-[0.15em] text-muted">{t("password")}</span>
        <input
          className={fieldCls}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
          maxLength={200}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[12px] uppercase tracking-[0.15em] text-muted">{t("emailOptional")}</span>
        <input
          className={fieldCls}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <MarkCaptcha key={captchaAttempt} onSolved={setCaptcha} />
      {error ? (
        <p className="text-sm text-red-500">{t.has(`errors.${error}`) ? t(`errors.${error}`) : t("errors.unknown_error")}</p>
      ) : null}
      <button
        type="submit"
        disabled={pending || !captcha}
        className="bg-accent text-accent-foreground rounded-full px-4 py-2.5 text-sm font-semibold uppercase tracking-wider hover:brightness-110 transition-all disabled:opacity-50"
      >
        {pending ? t("submitting") : t("submit")}
      </button>
      <p className="text-xs text-muted text-center">
        {t("haveAccount")}{" "}
        <a href={`/${locale}/login`} className="underline">{t("signIn")}</a>
      </p>
    </form>
  );
}
