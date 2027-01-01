"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, saveButtonClass } from "@/lib/admin-ui";
import {
  issueBooksInvoice, payBooksInvoice, saveBooksPlan, setBooksTenantPlan, setBooksTenantStatus, setBooksTrial, voidBooksInvoice,
  type SalesResult,
} from "@/app/actions/books-sales";
import type { BooksPlan } from "@/lib/books/admin";

/**
 * Формы админки продаж Trientes Books (слайс KO). Текст экрана рисует сервер (даты и суммы —
 * его форматом), здесь только поля и кнопки: второго форматирования тех же дат в браузере нет.
 */

const INPUT = "w-full min-w-0 bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

function useRun() {
  const t = useTranslations("admin.booksSales");
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<SalesResult>, after?: () => void) => start(async () => {
    const r = await fn();
    setMsg(r.ok ? { ok: true, text: t("saved") } : { ok: false, text: t.has(`error.${r.code}`) ? t(`error.${r.code}`) : t("errorCode", { code: r.code }) });
    if (r.ok) { after?.(); router.refresh(); }
  });
  const line = msg ? <p className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p> : null;
  return { run, busy, line };
}

const num = (s: string) => (s.trim() === "" ? null : Number.parseInt(s, 10));

export function PlanForm({ plan }: { plan: BooksPlan | null }) {
  const t = useTranslations("admin.booksSales");
  const { run, busy, line } = useRun();
  const init = {
    key: plan?.key ?? "", name: plan?.name ?? "", price: plan?.price ?? "", currency: plan?.currency ?? "EUR",
    period: plan?.period ?? ("MONTH" as const), trialDays: String(plan?.trial_days ?? 0), active: plan?.active ?? true,
    users: plan?.limits.users ? String(plan.limits.users) : "", docs: plan?.limits.documentsPerMonth ? String(plan.limits.documentsPerMonth) : "",
  };
  const [v, setV] = useState(init);
  const dirty = JSON.stringify(v) !== JSON.stringify(init);
  const bad = (s: string) => s.trim() !== "" && !/^\d{1,7}$/.test(s.trim());
  const invalid = !v.key.trim() || !v.name.trim() || bad(v.trialDays) || bad(v.users) || bad(v.docs);
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => {
      e.preventDefault();
      if (invalid) return;
      run(() => saveBooksPlan({
        key: v.key, name: v.name, price: v.price, currency: v.currency, period: v.period, trialDays: num(v.trialDays) ?? 0,
        active: v.active, users: num(v.users), documentsPerMonth: num(v.docs),
      }), plan ? undefined : () => setV(init));
    }}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.key")}</span>
          <input className={INPUT} value={v.key} disabled={!!plan} onChange={(e) => setV({ ...v, key: e.target.value })} placeholder="pro" /></label>
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.name")}</span>
          <input className={INPUT} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.price")}</span>
          <input className={INPUT} inputMode="decimal" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} placeholder={t("plan.pricePlaceholder")} /></label>
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.currency")}</span>
          <input className={INPUT} value={v.currency} maxLength={3} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase() })} /></label>
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.period")}</span>
          <select className={INPUT} value={v.period} onChange={(e) => setV({ ...v, period: e.target.value as "MONTH" | "YEAR" })}>
            <option value="MONTH">{t("period.MONTH")}</option><option value="YEAR">{t("period.YEAR")}</option>
          </select></label>
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.trialDays")}</span>
          <input className={INPUT} inputMode="numeric" value={v.trialDays} onChange={(e) => setV({ ...v, trialDays: e.target.value })} /></label>
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.users")}</span>
          <input className={INPUT} inputMode="numeric" value={v.users} onChange={(e) => setV({ ...v, users: e.target.value })} placeholder={t("plan.noLimit")} /></label>
        <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("plan.docs")}</span>
          <input className={INPUT} inputMode="numeric" value={v.docs} onChange={(e) => setV({ ...v, docs: e.target.value })} placeholder={t("plan.noLimit")} /></label>
      </div>
      {plan?.key !== "free" && (
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> {t("plan.active")}</label>
      )}
      <button className={saveButtonClass(dirty && !invalid)} disabled={busy || !dirty || invalid}>{plan ? t("plan.save") : t("plan.create")}</button>
      {line}
    </form>
  );
}

export function TenantPlanForm({ id, current, plans }: { id: string; current: string; plans: { key: string; name: string }[] }) {
  const t = useTranslations("admin.booksSales");
  const { run, busy, line } = useRun();
  const [v, setV] = useState(current);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("tenant.plan")}</span>
        <select className={INPUT} value={v} onChange={(e) => setV(e.target.value)}>
          {plans.map((p) => <option key={p.key} value={p.key}>{p.name} · {p.key}</option>)}
        </select></label>
      <button className={saveButtonClass(v !== current)} disabled={busy || v === current} onClick={() => run(() => setBooksTenantPlan(id, v))}>{t("tenant.setPlan")}</button>
      {line}
    </div>
  );
}

export function TrialForm({ id }: { id: string }) {
  const t = useTranslations("admin.booksSales");
  const { run, busy, line } = useRun();
  const [days, setDays] = useState("14");
  const [reason, setReason] = useState("");
  const ok = /^\d{1,3}$/.test(days.trim()) && reason.trim().length >= 3;
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("tenant.trialDays")}</span>
        <input className={INPUT} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></label>
      <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("reason")}</span>
        <input className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <p className="text-[12px] text-muted">{t("tenant.trialHint")}</p>
      <button className={ADMIN_BUTTON_SECONDARY} disabled={busy || !ok} onClick={() => run(() => setBooksTrial(id, Number(days), reason), () => setReason(""))}>{t("tenant.setTrial")}</button>
      {line}
    </div>
  );
}

export function StatusForm({ id, suspended }: { id: string; suspended: boolean }) {
  const t = useTranslations("admin.booksSales");
  const { run, busy, line } = useRun();
  const [reason, setReason] = useState("");
  const ok = reason.trim().length >= 3;
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("reason")}</span>
        <input className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button className={suspended ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON_DANGER} disabled={busy || !ok}
        onClick={() => run(() => setBooksTenantStatus(id, !suspended, reason), () => setReason(""))}>
        {suspended ? t("tenant.resume") : t("tenant.suspend")}
      </button>
      {!ok && <p className="text-[12px] text-muted">{t("reasonHint")}</p>}
      {line}
    </div>
  );
}

export function IssueInvoiceButton({ id, disabledReason }: { id: string; disabledReason: string | null }) {
  const t = useTranslations("admin.booksSales");
  const { run, busy, line } = useRun();
  return (
    <div className="flex flex-col gap-2">
      <button className={ADMIN_BUTTON} disabled={busy || !!disabledReason} onClick={() => run(() => issueBooksInvoice(id))}>{t("invoice.issue")}</button>
      {disabledReason && <p className="text-[12px] text-muted">{disabledReason}</p>}
      {line}
    </div>
  );
}

export function InvoiceActions({ id }: { id: string }) {
  const t = useTranslations("admin.booksSales");
  const { run, busy, line } = useRun();
  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const [voiding, setVoiding] = useState(false);
  return (
    <div className="flex flex-col gap-2 mt-3">
      <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("invoice.ref")}</span>
        <input className={INPUT} value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t("invoice.refPlaceholder")} /></label>
      <button className={ADMIN_BUTTON} disabled={busy || ref.trim().length < 2} onClick={() => run(() => payBooksInvoice(id, ref))}>{t("invoice.pay")}</button>
      {voiding ? (
        <>
          <label className="flex flex-col gap-1 min-w-0"><span className={LABEL}>{t("reason")}</span>
            <input className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <button className={ADMIN_BUTTON_DANGER} disabled={busy || reason.trim().length < 3} onClick={() => run(() => voidBooksInvoice(id, reason))}>{t("invoice.voidConfirm")}</button>
        </>
      ) : (
        <button className={ADMIN_BUTTON_SECONDARY} onClick={() => setVoiding(true)}>{t("invoice.void")}</button>
      )}
      {line}
    </div>
  );
}
