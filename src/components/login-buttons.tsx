"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { signInWithProvider } from "@/app/actions/auth";
import { TelegramLogin } from "@/components/telegram-login";
import { PasswordLoginForm } from "@/components/password-login-form";
import { TalerIdButton } from "@/components/taler-id-button";
import { EmailCodeForm } from "@/components/email-code-form";
import { PasskeyLoginButton } from "@/components/passkey-login-button";

export function LoginButtons({
  locale,
  telegramBotUsername,
  next,
  talerIdEnabled,
}: {
  locale: string;
  telegramBotUsername?: string;
  next?: string;
  talerIdEnabled?: boolean;
}) {
  const [pending, start] = useTransition();
  const t = useTranslations("register");
  return (
    <div className="flex flex-col gap-5">
      <PasskeyLoginButton locale={locale} next={next} />
      {talerIdEnabled ? <TalerIdButton /> : null}
      {talerIdEnabled ? <Separator label={t("orSeparator")} /> : null}
      <EmailCodeForm mode="login" locale={locale} next={next} />
      <Separator label={t("orSeparator")} />
      <PasswordLoginForm locale={locale} next={next} />
      <button
        type="button"
        disabled={pending}
        onClick={() => start(() => signInWithProvider("google"))}
        className="bg-blue text-blue-foreground rounded-full px-4 py-2.5 text-sm font-semibold uppercase tracking-wider hover:brightness-110 transition-all disabled:opacity-50"
      >
        {t("continueWithGoogle")}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => start(() => signInWithProvider("github"))}
        className="bg-card-alt text-foreground border border-hairline rounded-md px-4 py-2.5 text-sm font-medium transition-colors hover:bg-card disabled:opacity-50"
      >
        {t("continueWithGitHub")}
      </button>
      {telegramBotUsername ? (
        <div className="pt-4 mt-2 border-t border-hairline">
          <TelegramLogin botUsername={telegramBotUsername} />
        </div>
      ) : null}
    </div>
  );
}

function Separator({ label }: { label: string }) {
  return (
    <div className="relative flex items-center my-1">
      <div className="flex-grow border-t border-hairline" />
      <span className="px-3 text-[11px] uppercase tracking-[0.2em] text-muted">{label}</span>
      <div className="flex-grow border-t border-hairline" />
    </div>
  );
}
