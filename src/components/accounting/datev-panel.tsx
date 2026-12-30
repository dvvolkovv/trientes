"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { saveDatevSettings } from "@/app/actions/accounting";
import { ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook, saveButtonClass } from "@/lib/admin-ui";
import { LEDGER_ACCOUNTS, type LedgerAccount } from "@/lib/accounting/accounts";
import { DATEV_CHARTS, DATEV_CHART_HINTS, type DatevBlock, type DatevChart, type DatevSettings } from "@/lib/accounting/datev";

/**
 * Выгрузка в DATEV (слайс JZ): реквизиты клиента у консультанта, соответствие счетов и
 * кнопка файла. Причину, по которой файла нет, экран называет **до** нажатия тем же
 * правилом, что маршрут (`datevBlock`) — погасшая кнопка без слов была бы дефектом BG.
 */
export function DatevPanel({
  companyId,
  settings,
  canWrite,
  canExport,
  block,
  used,
  exportHref,
}: {
  companyId: string;
  settings: DatevSettings | null;
  canWrite: boolean;
  canExport: boolean;
  block: DatevBlock | null;
  used: LedgerAccount[];
  exportHref: string;
}) {
  const t = useTranslations("cabinetAccounting");
  const router = useRouter();
  const initial = {
    chart: (settings?.chart ?? "SKR03") as DatevChart,
    advisor: settings ? String(settings.advisor) : "",
    client: settings ? String(settings.client) : "",
    fiscalStartMonth: String(settings?.fiscalStartMonth ?? 1),
    accounts: Object.fromEntries(LEDGER_ACCOUNTS.map((a) => [a, settings?.accounts[a] ?? ""])) as Record<
      LedgerAccount,
      string
    >,
  };
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  function fillHints() {
    if (form.chart === "OWN") return;
    const hints = DATEV_CHART_HINTS[form.chart];
    // Подсказка заполняет только пустые поля: уже названный консультантом счёт старше.
    setForm((f) => ({
      ...f,
      accounts: Object.fromEntries(
        LEDGER_ACCOUNTS.map((a) => [a, f.accounts[a] || hints[a] || ""]),
      ) as Record<LedgerAccount, string>,
    }));
    setSaved(false);
  }

  function submit(clear = false) {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await saveDatevSettings(clear ? { companyId, clear: true } : { companyId, ...form });
      if (!res.ok) {
        setError(
          res.account
            ? t(`datev.error.${res.reason}` as "datev.error.account_invalid", { account: t(`account.${res.account}` as never) })
            : t(`datev.error.${res.reason}` as never),
        );
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  const blockText = block
    ? block.reason === "accounts_missing"
      ? t("datev.block.accounts_missing", {
          accounts: block.accounts.map((a) => t(`account.${a}` as never)).join(", "),
        })
      : t(`datev.block.${block.reason}` as never)
    : null;

  return (
    <div className="mt-4 rounded-[12px] border border-hairline bg-card p-3">
      <h3 className="text-[13px] font-semibold">{t("datev.heading")}</h3>
      <p className="mt-1 text-[12px] leading-snug text-muted">{t("datev.hint")}</p>

      {canWrite ? (
        <div className="mt-3 flex flex-col gap-3">
          <div>
            <p className="mb-1 text-[11.5px] uppercase tracking-[0.14em] text-muted">{t("datev.chart")}</p>
            <div className="flex flex-wrap gap-2">
              {DATEV_CHARTS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`${ADMIN_PILL} ${adminChoiceLook(null, form.chart === c).className}`}
                  onClick={() => {
                    setForm((f) => ({ ...f, chart: c }));
                    setSaved(false);
                  }}
                >
                  {c === "OWN" ? t("datev.chartOwn") : c}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                ["advisor", "datev.advisor"],
                ["client", "datev.client"],
                ["fiscalStartMonth", "datev.fiscalStart"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex min-w-0 flex-col gap-1 text-[11.5px] uppercase tracking-[0.14em] text-muted">
                {t(label as never)}
                <input
                  inputMode="numeric"
                  className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] normal-case tracking-normal text-foreground md:text-[14px] num"
                  value={form[key]}
                  onChange={(e) => {
                    const v = e.target.value;
                    setForm((f) => ({ ...f, [key]: v }));
                    setSaved(false);
                  }}
                />
              </label>
            ))}
          </div>

          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] uppercase tracking-[0.14em] text-muted">{t("datev.accounts")}</p>
              {form.chart !== "OWN" ? (
                <button type="button" className="text-[12px] text-accent hover:underline" onClick={fillHints}>
                  {t("datev.fillHints", { chart: form.chart })}
                </button>
              ) : null}
            </div>
            <ul className="flex flex-col gap-1">
              {LEDGER_ACCOUNTS.map((a) => (
                <li key={a} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 flex-1 text-[12.5px]">
                    {t(`account.${a}` as never)}
                    {used.includes(a) ? <span className="ms-2 text-[11px] text-muted">{t("datev.used")}</span> : null}
                  </span>
                  <input
                    inputMode="numeric"
                    aria-label={t(`account.${a}` as never)}
                    className="w-28 shrink-0 rounded-[10px] border border-hairline bg-card px-3 py-1.5 text-[16px] md:text-[14px] num"
                    value={form.accounts[a]}
                    onChange={(e) => {
                      const v = e.target.value;
                      setForm((f) => ({ ...f, accounts: { ...f.accounts, [a]: v } }));
                      setSaved(false);
                    }}
                  />
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11.5px] leading-snug text-muted">{t("datev.accountsNote")}</p>
          </div>

          {error ? <p className="text-[12.5px] text-danger">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!dirty || pending} className={saveButtonClass(dirty)} onClick={() => submit()}>
              {dirty ? t("datev.save") : saved ? t("datev.saved") : t("datev.allSaved")}
            </button>
            {settings ? (
              <button type="button" disabled={pending} className={ADMIN_BUTTON_SECONDARY} onClick={() => submit(true)}>
                {t("datev.clear")}
              </button>
            ) : null}
          </div>
        </div>
      ) : settings ? (
        <p className="mt-2 text-[12px] text-muted num">
          {t("datev.summary", { chart: settings.chart === "OWN" ? t("datev.chartOwn") : settings.chart, advisor: settings.advisor, client: settings.client })}
        </p>
      ) : null}

      <div className="mt-4">
        {blockText ? (
          <p className="rounded-[10px] border border-hairline p-2 text-[12px] leading-snug text-muted">{blockText}</p>
        ) : canExport ? (
          <a className={ADMIN_BUTTON_SECONDARY} href={exportHref}>
            {t("datev.download")}
          </a>
        ) : (
          <p className="text-[12px] text-muted">{t("export.forbidden")}</p>
        )}
      </div>
    </div>
  );
}
