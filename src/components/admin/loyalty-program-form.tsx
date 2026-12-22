"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, saveButtonClass } from "@/lib/admin-ui";
import { saveLoyaltyProgram } from "@/app/actions/loyalty-admin";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

/**
 * Правила программы: валюта и окно оборота. Валюта нужна затем, что суммы разных валют
 * не складываются (CK, CL, EI) — в оборот идут только чеки в ней, и это сказано строкой,
 * а не спрятано в коде.
 */
export function LoyaltyProgramForm({
  currency,
  days,
  currencies,
}: {
  currency: string;
  days: number;
  currencies: string[];
}) {
  const t = useTranslations("admin.loyalty");
  const [cur, setCur] = useState(currency);
  const [d, setD] = useState(String(days));
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = cur !== currency || d !== String(days);

  return (
    <section className="mt-6">
      <h2 className="text-base font-semibold mb-3">{t("program.heading")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 min-w-0">
          <span className={LABEL}>{t("program.currency")}</span>
          <select className={INPUT} value={cur} onChange={(e) => setCur(e.target.value)}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <span className="text-[12px] text-muted">{t("program.currencyHint")}</span>
        </label>
        <label className="grid gap-1.5 min-w-0">
          <span className={LABEL}>{t("program.days")}</span>
          <input className={INPUT} inputMode="numeric" value={d} onChange={(e) => setD(e.target.value)} />
          <span className="text-[12px] text-muted">{t("program.daysHint")}</span>
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={saveButtonClass(dirty)}
          disabled={!dirty || pending}
          onClick={() =>
            start(async () => {
              setErr(null);
              setMsg(null);
              const res = await saveLoyaltyProgram({ currency: cur, days: d });
              if (res.ok) setMsg(t("program.saved"));
              else setErr(t(`error.${res.reason}`));
            })
          }
        >
          {t("program.save")}
        </button>
        {msg ? <span className="text-sm text-muted">{msg}</span> : null}
        {err ? <span className="text-sm text-down">{err}</span> : null}
      </div>
    </section>
  );
}
