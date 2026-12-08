"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { removeSupplyResponsible, setSupplyApprovalLimit, setSupplyResponsible } from "@/app/actions/supply";
import { SUPPLY_SCOPES, type SupplyScopeKind } from "@/lib/supply/reorder";
import { effectiveOption } from "@/lib/supply/select";

export type ResponsibleViewRow = {
  id: string;
  scope: SupplyScopeKind;
  scopeLabel: string;
  userLabel: string;
};

export type ScopeOption = { id: string; name: string };

/**
 * Ответственные товароведы и лимит утверждения (ТЗ WPP 15.5, слайс EV).
 *
 * Назначает носитель `supply: EDIT` — это адресация работы, а не выдача прав (прецедент
 * BF). Лимит ставит **только владелец**: предел, который может поднять тот, кого он
 * ограничивает, пределом не является (решение ES о политиках), поэтому форма лимита у
 * остальных не показывается вовсе — кнопка-обманка хуже отказа (правило BI).
 */
export function ResponsibleSection({
  companyId,
  rows,
  products,
  categories,
  warehouses,
  targets,
  editable,
  isOwner,
  limit,
  limitCurrency,
  currencies,
}: {
  companyId: string;
  rows: ResponsibleViewRow[];
  products: ScopeOption[];
  categories: ScopeOption[];
  warehouses: ScopeOption[];
  targets: { userId: string; label: string }[];
  editable: boolean;
  isOwner: boolean;
  limit: number | null;
  limitCurrency: string | null;
  currencies: string[];
}) {
  const t = useTranslations("supply");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<SupplyScopeKind>("WAREHOUSE");
  const [keyRaw, setKey] = useState("");
  const [userRaw, setUser] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [limitRaw, setLimit] = useState(limit === null ? "" : String(limit));
  const [currencyRaw, setCurrency] = useState(limitCurrency ?? currencies[0] ?? "EUR");
  const [limitError, setLimitError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  const btn = "h-12 px-4 rounded-md border border-hairline text-sm disabled:opacity-50";
  const primary = "h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50";

  const options = scope === "PRODUCT" ? products : scope === "CATEGORY" ? categories : warehouses;
  // Список мог прийти позже формы — тот же приём, что у правил автозаказа.
  const scopeKey = effectiveOption(options.map((o) => o.id), keyRaw);
  const userId = effectiveOption(targets.map((o) => o.userId), userRaw);

  return (
    <>
      <section className="mb-10">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("responsibleHeading")}</h2>
        <p className="text-sm text-muted mb-3">{t("responsibleIntro")}</p>
        {rows.length === 0 ? (
          <p className="text-sm text-muted mb-3">{t("responsibleEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2 mb-3">
            {rows.map((r) => (
              <li key={r.id} className="border border-hairline rounded-lg p-3">
                <div className="text-sm font-medium">{r.userLabel}</div>
                <div className="text-[11px] text-muted">
                  {t(`scope.${r.scope}`)} · {r.scopeLabel}
                </div>
                {editable ? (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setError(null);
                      start(async () => {
                        const res = await removeSupplyResponsible(companyId, r.id);
                        if (res.ok) router.refresh();
                        else setError(res.reason);
                      });
                    }}
                    className={`${btn} mt-3`}
                  >
                    {t("responsibleRemove")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {editable ? (
          targets.length === 0 ? (
            <p className="text-sm text-muted">{t("responsibleNeedTargets")}</p>
          ) : !open ? (
            <button type="button" onClick={() => setOpen(true)} className={btn}>
              {t("responsibleAdd")}
            </button>
          ) : (
            <div className="border border-hairline rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                {SUPPLY_SCOPES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setScope(s);
                      setKey("");
                    }}
                    className={`h-11 px-4 rounded-md border text-sm ${
                      scope === s ? "border-accent text-accent" : "border-hairline"
                    }`}
                  >
                    {t(`scope.${s}`)}
                  </button>
                ))}
              </div>
              <div className="grid md:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className={label}>{t(`scopeKey.${scope}`)}</span>
                  <select value={scopeKey} onChange={(e) => setKey(e.target.value)} className={field}>
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={label}>{t("responsiblePerson")}</span>
                  <select value={userId} onChange={(e) => setUser(e.target.value)} className={field}>
                    {targets.map((o) => (
                      <option key={o.userId} value={o.userId}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    start(async () => {
                      const res = await setSupplyResponsible(companyId, { scope, scopeKey, userId });
                      if (res.ok) {
                        setOpen(false);
                        router.refresh();
                      } else {
                        setError(res.reason);
                      }
                    });
                  }}
                  className={primary}
                >
                  {t("save")}
                </button>
                <button type="button" onClick={() => setOpen(false)} className={btn}>
                  {t("cancel")}
                </button>
              </div>
              {options.length === 0 ? <p className="text-[13px] text-muted">{t("responsibleNeedScope")}</p> : null}
              {error ? <p className="text-[13px] text-red-500">{t(`error.${error}`)}</p> : null}
            </div>
          )
        ) : null}
      </section>

      {isOwner ? (
        <section className="mb-10">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("limitHeading")}</h2>
          <p className="text-sm text-muted mb-3">{t("limitIntro")}</p>
          <div className="border border-hairline rounded-lg p-4 space-y-3">
            <div className="grid md:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className={label}>{t("limitAmount")}</span>
                <input value={limitRaw} onChange={(e) => setLimit(e.target.value)} className={`${field} num`} />
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("limitCurrency")}</span>
                <select value={currencyRaw} onChange={(e) => setCurrency(e.target.value)} className={field}>
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setLimitError(null);
                start(async () => {
                  const res = await setSupplyApprovalLimit(companyId, {
                    limit: limitRaw.trim() || null,
                    currency: currencyRaw,
                  });
                  if (res.ok) router.refresh();
                  else setLimitError(res.reason);
                });
              }}
              className={primary}
            >
              {t("save")}
            </button>
            {/* Пустое поле снимает лимит, а не ставит ноль: ноль — это не предел, а запрет. */}
            <p className="text-[11px] text-muted">{t("limitHint")}</p>
            {limitError ? <p className="text-[13px] text-red-500">{t(`error.${limitError}`)}</p> : null}
          </div>
        </section>
      ) : null}
    </>
  );
}
