"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { setAccountingCurrency } from "@/app/actions/accounting";
import { saveButtonClass } from "@/lib/admin-ui";

/**
 * Валюта учёта (слайс HJ). Пустое значение её снимает, а не пишет пустую строку: «не
 * названа» — законное состояние, при котором итогов журнала нет, а документы видны.
 *
 * Кнопка тиха, пока менять нечего (правило GM), а отказ стоит у самой кнопки, а не внизу
 * раздела: на телефоне нижняя строка оказывается за краем экрана (дефект CL/EI).
 */
export function AccountingCurrencyPanel({
  companyId,
  current,
  currencies,
  suggestion,
  canWrite,
}: {
  companyId: string;
  current: string | null;
  currencies: readonly string[];
  /** Валюта странового профиля (слайс HA) — подсказка, а не подстановка. */
  suggestion: string | null;
  canWrite: boolean;
}) {
  const t = useTranslations("cabinetAccounting");
  const router = useRouter();
  const [value, setValue] = useState(current ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const dirty = (current ?? "") !== value;

  function submit() {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await setAccountingCurrency({ companyId, currency: value });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <section className="mt-7">
      <h2 className="mb-2 text-[12px] uppercase tracking-[0.2em] text-muted">{t("currency.heading")}</h2>
      <p className="mb-3 text-[12.5px] leading-snug text-muted">{t("currency.hint")}</p>

      {canWrite ? (
        <div className="rounded-[12px] border border-hairline bg-card p-3">
          <label className="text-[12px] uppercase tracking-[0.14em] text-muted" htmlFor="accounting-currency">
            {t("currency.label")}
          </label>
          <select
            id="accounting-currency"
            className="mt-1 w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setSaved(false);
            }}
          >
            <option value="">{t("currency.none")}</option>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {suggestion && !current ? (
            <p className="mt-2 text-[11.5px] leading-snug text-muted">
              {t("currency.suggestion", { currency: suggestion })}
            </p>
          ) : null}
          <button
            type="button"
            className={`mt-3 ${saveButtonClass(dirty)}`}
            onClick={submit}
            disabled={pending || !dirty}
          >
            {t("currency.save")}
          </button>
          {error ? <p className="mt-2 text-[12.5px] text-down">{t(`currency.error.${error}` as never)}</p> : null}
          {!error && saved ? <p className="mt-2 text-[12.5px] text-up">{t("currency.saved")}</p> : null}
        </div>
      ) : (
        <p className="rounded-[12px] border border-hairline bg-card p-3 text-[12.5px] leading-snug text-muted">
          {current ? t("currency.readonly", { currency: current }) : t("currency.readonlyNone")}
        </p>
      )}
    </section>
  );
}
