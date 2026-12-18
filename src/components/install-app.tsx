"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_TILE } from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * Предложение поставить сайт приложением (слайс GW, ТЗ «Мобильная версия», п. 1).
 *
 * Показывается **только когда работает**: Android отдаёт `beforeinstallprompt`, и тогда
 * это кнопка; iOS его не отдаёт вовсе, и там — короткая подсказка «Поделиться → На
 * экран „Домой“»; уже установленное приложение (`display-mode: standalone`) не
 * показывает ни того, ни другого. Кнопка, за которой нет действия, — обманка (BI).
 *
 * Место — кабинет, а не всплывающая полоса поверх страницы: просьба установить
 * приложение поверх чужой работы это то же, что рассылка без согласия (разбор BG).
 *
 * Что умеет браузер, спрашивается в эффекте, а не при отрисовке: сервер этого не знает,
 * и посчитанное на нём значение разошлось бы с браузером (урок BY о гидратации).
 */
export function InstallApp() {
  const t = useTranslations("common.install");
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [ios, setIos] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      // iOS Safari своего media-query не ставит и отвечает собственным полем.
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) return;

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);

    const ua = window.navigator.userAgent;
    const isIos = /iPad|iPhone|iPod/.test(ua) ||
      // iPadOS с 13-й версии представляется Mac'ом, и отличает его сенсорный ввод.
      (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1);
    if (isIos) setIos(true);

    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (!prompt && !ios) return null;

  return (
    <section className={`${ADMIN_TILE} mt-4 block`}>
      <div className="flex items-start gap-3">
        <LineIcon name="download" className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">{t("title")}</h2>
          <p className="mt-1 text-[13px] text-muted">{t("hint")}</p>
          {prompt ? (
            <button
              type="button"
              className={`${ADMIN_BUTTON} mt-3`}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await prompt.prompt();
                  await prompt.userChoice;
                } finally {
                  // Второй раз один и тот же запрос браузер не исполняет.
                  setPrompt(null);
                  setBusy(false);
                }
              }}
            >
              {busy ? t("busy") : t("button")}
            </button>
          ) : (
            <p className="mt-2 text-[13px] text-foreground">{t("ios")}</p>
          )}
        </div>
      </div>
    </section>
  );
}
