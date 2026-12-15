"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updatePreferences } from "@/app/actions/settings";
import { useTranslations } from "next-intl";
import { saveButtonClass } from "@/lib/admin-ui";
import { SUPPORTED_LOCALES, LOCALE_LABELS } from "@/lib/locales";

const CURRENCIES = ["USD", "EUR", "RUB", "GBP", "JPY", "CNY", "BTC", "ETH", "DASH"];
const THEMES = ["light", "dark", "system"] as const;

/**
 * Значение темы в базе и его подпись на экране — разные вещи: значение
 * («dark») уходит в настройки, подпись читает человек и обязана быть на его
 * языке. Карта держит их рядом, чтобы новая тема не выехала английским словом.
 */
const THEME_LABEL_KEYS: Record<(typeof THEMES)[number], string> = {
  light: "themeLight",
  dark: "themeDark",
  system: "themeSystem",
};

const fieldCls =
  "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm placeholder:text-muted focus:ring-1 focus:ring-accent outline-none";
const labelCls = "text-[12px] uppercase tracking-[0.15em] text-muted mb-2 block";

export function SettingsForm(props: {
  initialLocale: string;
  initialCurrency: string;
  initialTheme: string;
}) {
  const [locale, setLocale] = useState(props.initialLocale);
  const [currency, setCurrency] = useState(props.initialCurrency);
  const [theme, setTheme] = useState(props.initialTheme);
  const [pending, start] = useTransition();
  const router = useRouter();
  const t = useTranslations("common");

  /**
   * Пока ничего не выбрано заново — кнопка тихая (правило GM). Сравниваем с тем,
   * что пришло с сервера: вернул прежнее значение — сохранять снова нечего.
   */
  const dirty =
    locale !== props.initialLocale ||
    currency !== props.initialCurrency ||
    theme !== props.initialTheme;

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          await updatePreferences({ locale, currency, theme });
          router.refresh();
        });
      }}
    >
      <div>
        <label className={labelCls}>{t("languageLabel")}</label>
        <select
          className={fieldCls}
          value={locale}
          onChange={(e) => setLocale(e.target.value)}
        >
          {SUPPORTED_LOCALES.map((l) => (
            <option key={l} value={l}>
              {LOCALE_LABELS[l]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={labelCls}>{t("currencyLabel")}</label>
        <select
          className={fieldCls}
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
        >
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={labelCls}>{t("themeLabel")}</label>
        <select
          className={fieldCls}
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
        >
          {THEMES.map((value) => (
            <option key={value} value={value}>
              {t(THEME_LABEL_KEYS[value])}
            </option>
          ))}
        </select>
      </div>
      {/* Слово на кнопке было вписано по-английски и выходило «SAVE» на всех
          двенадцати языках — та же дыра, что чинила уборка AU. */}
      <div className="flex flex-col gap-2">
        <button
          type="submit"
          disabled={pending || !dirty}
          className={saveButtonClass(dirty && !pending)}
        >
          {dirty ? t("saveChanges") : t("save")}
        </button>
        {dirty ? null : (
          <p className="text-[13px] text-muted">
            <span className="text-up">✓</span> {t("allSaved")}
          </p>
        )}
      </div>
    </form>
  );
}
