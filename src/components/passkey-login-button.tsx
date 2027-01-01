"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";

/**
 * «Войти по отпечатку или лицу» (слайс LF). Кнопки нет, пока браузер не сказал,
 * что умеет ключи: что умеет браузер, спрашиваем в эффекте, а не при отрисовке
 * (урок BY о гидратации), а кнопка, которой нечем нажать, — обманка (правило BI).
 */
export function PasskeyLoginButton({ locale, next }: { locale: string; next?: string }) {
  const t = useTranslations("login.passkey");
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSupported(browserSupportsWebAuthn());
  }, []);

  if (!supported) return null;

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const o = await fetch("/api/auth/passkey/options", { method: "POST" });
      const oj = (await o.json()) as { options?: unknown; error?: string };
      if (!o.ok || !oj.options) {
        setError(t.has(`error.${oj.error}`) ? t(`error.${oj.error}`) : t("error.generic"));
        return;
      }
      let response: unknown;
      try {
        response = await startAuthentication(oj.options as Parameters<typeof startAuthentication>[0]);
      } catch {
        // Человек закрыл окно устройства или ключа на нём нет — не ошибка сайта.
        setError(t("error.cancelled"));
        return;
      }
      const v = await fetch("/api/auth/passkey/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ response, locale, next }),
      });
      const vj = (await v.json()) as { redirect?: string; error?: string };
      if (!v.ok || !vj.redirect) {
        setError(t.has(`error.${vj.error}`) ? t(`error.${vj.error}`) : t("error.generic"));
        return;
      }
      window.location.assign(vj.redirect);
    } catch {
      setError(t("error.generic"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" disabled={busy} onClick={go} className={`${ADMIN_BUTTON_SECONDARY} gap-2`}>
        <LineIcon name="fingerprint" />
        {t("button")}
      </button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
