"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { saveLedgerExportSettings } from "@/app/actions/accounting";
import { ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook, saveButtonClass } from "@/lib/admin-ui";
import { LEDGER_ACCOUNTS, type LedgerAccount } from "@/lib/accounting/accounts";
import {
  DATE_FORMATS,
  type DateFormat,
  type LedgerExportBlock,
  type LedgerExportSettings,
  type LedgerExportTarget,
} from "@/lib/accounting/ledger-export";

/**
 * Выгрузка в Xero или QuickBooks Online (слайс KA). Вид и порядок — как у панели DATEV
 * (JZ): соответствие счетов, причина отказа до нажатия тем же правилом, что у маршрута
 * (`ledgerExportBlock`), и кнопка файла.
 */
export function LedgerExportPanel({
  companyId,
  target,
  settings,
  canWrite,
  canExport,
  block,
  used,
  exportHref,
}: {
  companyId: string;
  target: LedgerExportTarget;
  settings: LedgerExportSettings | null;
  canWrite: boolean;
  canExport: boolean;
  block: LedgerExportBlock | null;
  used: LedgerAccount[];
  exportHref: string;
}) {
  const t = useTranslations("cabinetAccounting");
  const router = useRouter();
  const k = (key: string) => `ledgerExport.${target}.${key}` as never;
  const initial = {
    dateFormat: (settings?.dateFormat ?? "DMY") as DateFormat,
    taxRate: settings?.taxRate ?? "",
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

  function submit(clear = false) {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await saveLedgerExportSettings(
        clear ? { companyId, target, clear: true } : { companyId, target, ...form },
      );
      if (!res.ok) {
        setError(
          t(`ledgerExport.error.${res.reason}` as "ledgerExport.error.account_invalid", {
            account: res.account ? t(`account.${res.account}` as never) : "",
          }),
        );
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  const blockText = block
    ? block.reason === "accounts_missing"
      ? t("ledgerExport.block.accounts_missing", {
          accounts: block.accounts.map((a) => t(`account.${a}` as never)).join(", "),
        })
      : t(`ledgerExport.block.${block.reason}` as never)
    : null;

  return (
    <div className="mt-4 rounded-[12px] border border-hairline bg-card p-3">
      <h3 className="text-[13px] font-semibold">{t(k("heading"))}</h3>
      <p className="mt-1 text-[12px] leading-snug text-muted">{t(k("hint"))}</p>

      {canWrite ? (
        <div className="mt-3 flex flex-col gap-3">
          <div>
            <p className="mb-1 text-[11.5px] uppercase tracking-[0.14em] text-muted">{t("ledgerExport.dateFormat")}</p>
            <div className="flex flex-wrap gap-2">
              {DATE_FORMATS.map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`${ADMIN_PILL} ${adminChoiceLook(null, form.dateFormat === f).className}`}
                  onClick={() => {
                    setForm((s) => ({ ...s, dateFormat: f }));
                    setSaved(false);
                  }}
                >
                  {f === "DMY" ? "31/12/2026" : "12/31/2026"}
                </button>
              ))}
            </div>
          </div>

          {target === "xero" ? (
            <label className="flex min-w-0 flex-col gap-1 text-[11.5px] uppercase tracking-[0.14em] text-muted">
              {t("ledgerExport.xero.taxRate")}
              <input
                className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] normal-case tracking-normal text-foreground md:text-[14px]"
                value={form.taxRate}
                placeholder="Tax Exempt"
                onChange={(e) => {
                  const v = e.target.value;
                  setForm((s) => ({ ...s, taxRate: v }));
                  setSaved(false);
                }}
              />
              <span className="normal-case tracking-normal text-[11.5px] leading-snug">{t("ledgerExport.xero.taxRateHint")}</span>
            </label>
          ) : null}

          <div>
            <p className="mb-1 text-[11.5px] uppercase tracking-[0.14em] text-muted">{t(k("accounts"))}</p>
            <ul className="flex flex-col gap-1">
              {LEDGER_ACCOUNTS.map((a) => (
                <li key={a} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 flex-1 text-[12.5px]">
                    {t(`account.${a}` as never)}
                    {used.includes(a) ? <span className="ms-2 text-[11px] text-muted">{t("datev.used")}</span> : null}
                  </span>
                  <input
                    aria-label={t(`account.${a}` as never)}
                    className={`${target === "xero" ? "w-28" : "w-full sm:w-56"} shrink-0 rounded-[10px] border border-hairline bg-card px-3 py-1.5 text-[16px] md:text-[14px]`}
                    value={form.accounts[a]}
                    onChange={(e) => {
                      const v = e.target.value;
                      setForm((s) => ({ ...s, accounts: { ...s.accounts, [a]: v } }));
                      setSaved(false);
                    }}
                  />
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11.5px] leading-snug text-muted">{t("ledgerExport.accountsNote")}</p>
          </div>

          {error ? <p className="text-[12.5px] text-danger">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!dirty || pending} className={saveButtonClass(dirty)} onClick={() => submit()}>
              {dirty ? t(k("save")) : saved ? t("datev.saved") : t("datev.allSaved")}
            </button>
            {settings ? (
              <button type="button" disabled={pending} className={ADMIN_BUTTON_SECONDARY} onClick={() => submit(true)}>
                {t(k("clear"))}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="mt-4">
        {blockText ? (
          <p className="rounded-[10px] border border-hairline p-2 text-[12px] leading-snug text-muted">{blockText}</p>
        ) : canExport ? (
          <a className={ADMIN_BUTTON_SECONDARY} href={exportHref}>
            {t(k("download"))}
          </a>
        ) : (
          <p className="text-[12px] text-muted">{t("export.forbidden")}</p>
        )}
      </div>
    </div>
  );
}
