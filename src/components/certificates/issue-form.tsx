"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { issueCertificate } from "@/app/actions/certificates";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { CERT_DEFAULT_MONTHS } from "@/lib/certificates/rules";
import { SALE_PAYMENTS } from "@/lib/sales/rules";
import { intlLocale } from "@/lib/locales";

/**
 * Выпуск подарочного сертификата (слайс IU). Код показывается **один раз** — здесь и в
 * письме получателю; дальше в базе только его sha256.
 */
export function IssueCertificateForm({
  companyId,
  locale,
  currencies,
  defaultCurrency,
}: {
  companyId: string;
  locale: string;
  currencies: readonly string[];
  defaultCurrency: string;
}) {
  const t = useTranslations("cabinetCertificates");
  const ts = useTranslations("cabinetSales");
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [months, setMonths] = useState(String(CERT_DEFAULT_MONTHS));
  const [payment, setPayment] = useState<string>("CASH");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ number: number; code: string; emailed: boolean; expiresAt: string } | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]";
  const label = "text-[11.5px] font-semibold uppercase tracking-[0.06em] text-muted";

  function submit() {
    setError(null);
    start(async () => {
      const res = await issueCertificate(companyId, locale, {
        amount,
        currency,
        months,
        payment,
        email: email || null,
        name: name || null,
      });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setDone({ number: res.number, code: res.code, emailed: res.emailed, expiresAt: res.expiresAt });
      setAmount("");
      setEmail("");
      setName("");
      router.refresh();
    });
  }

  if (done) {
    const until = new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(done.expiresAt),
    );
    return (
      <div className="rounded-[14px] border border-hairline bg-card p-4">
        <h2 className="text-[15px] font-semibold">{t("issued.heading", { number: done.number })}</h2>
        <p className="num mt-3 text-[24px] font-bold tracking-[0.04em]">{done.code}</p>
        <p className="mt-2 text-[12.5px] leading-snug text-muted">
          {t("issued.once")} {t("issued.until", { until })}
        </p>
        <p className="mt-1 text-[12.5px] leading-snug text-muted">
          {done.emailed ? t("issued.emailed") : t("issued.notEmailed")}
        </p>
        <button type="button" onClick={() => setDone(null)} className={`mt-4 ${ADMIN_BUTTON_SECONDARY}`}>
          {t("issued.another")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-[14px] border border-hairline bg-card p-4">
      <h2 className="text-[15px] font-semibold">{t("form.heading")}</h2>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <label className="block min-w-0 space-y-1">
          <span className={label}>{t("form.amount")}</span>
          <input value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} className={field} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("form.currency")}</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={field}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block space-y-1">
        <span className={label}>{t("form.months")}</span>
        <input value={months} inputMode="numeric" onChange={(e) => setMonths(e.target.value)} className={field} />
      </label>
      <fieldset>
        <legend className={label}>{t("form.payment")}</legend>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {SALE_PAYMENTS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPayment(p)}
              aria-pressed={payment === p}
              className={`min-h-12 rounded-[10px] border px-3 text-[13px] ${
                payment === p ? "border-accent text-accent" : "border-hairline hover:border-accent"
              }`}
            >
              {ts(`paymentKind.${p}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="block space-y-1">
        <span className={label}>{t("form.email")}</span>
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          className={field}
        />
      </label>
      <label className="block space-y-1">
        <span className={label}>{t("form.name")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
      </label>
      <p className="text-[11.5px] leading-snug text-muted">{t("form.hint")}</p>
      {error ? <p className="text-[12.5px] leading-snug text-danger">{t(`error.${error}`)}</p> : null}
      <button type="button" onClick={submit} disabled={pending || amount.trim() === ""} className={ADMIN_BUTTON}>
        {pending ? t("form.saving") : t("form.submit")}
      </button>
    </div>
  );
}
