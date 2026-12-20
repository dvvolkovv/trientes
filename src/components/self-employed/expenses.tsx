"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { removeExpense } from "@/app/actions/self-employed";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { EXPENSE_CATEGORIES, EXPENSE_NOTE_MAX } from "@/lib/self-employed/rules";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_PILL, adminChoiceLook, saveButtonClass } from "@/lib/admin-ui";
import { FilePicker } from "@/components/common/file-picker";

export type ExpenseRow = {
  id: string;
  day: string;
  category: string;
  amountLabel: string;
  note: string | null;
  orderNumber: number | null;
  photoUrl: string | null;
};

export type ExpenseOrderOption = { id: string; number: number; title: string };

/**
 * Расходы самозанятого (слайс HM, ТЗ «Расходы: материалы, топливо, инструмент — фото чека
 * и привязка к заказу»).
 *
 * Форма и файл уходят **одной дверью** (`POST /api/self-employed/expense`, приём DF): две
 * двери дали бы либо строку без доказательства, либо файл без строки.
 */
export function SelfEmployedExpenses({
  rows,
  orders,
  defaultCurrency,
  today,
}: {
  rows: ExpenseRow[];
  orders: ExpenseOrderOption[];
  defaultCurrency: string;
  today: string;
}) {
  const t = useTranslations("selfEmployed");
  const router = useRouter();
  const [day, setDay] = useState(today);
  const [category, setCategory] = useState<string>("materials");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [note, setNote] = useState("");
  const [orderId, setOrderId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const busy = useRef(false);

  const dirty = amount.trim().length > 0;

  async function submit() {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setSaved(false);
    try {
      const form = new FormData();
      form.set("day", day);
      form.set("category", category);
      form.set("amount", amount);
      form.set("currency", currency);
      form.set("note", note);
      form.set("orderId", orderId);
      if (file) form.set("file", file);
      const res = await fetch("/api/self-employed/expense", { method: "POST", body: form });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) {
        setError(json?.error ?? "save_failed");
        return;
      }
      setAmount("");
      setNote("");
      setFile(null);
      setSaved(true);
      router.refresh();
    } finally {
      busy.current = false;
    }
  }

  function remove(id: string) {
    setError(null);
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      return;
    }
    start(async () => {
      const res = await removeExpense({ expenseId: id });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setConfirmDelete(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-[14px] border border-hairline bg-card p-3">
        <div className="text-[13px] font-semibold">{t("expenses.add")}</div>
        <div className="flex flex-wrap gap-2">
          {EXPENSE_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              className={`${ADMIN_PILL} ${adminChoiceLook(null, category === c).className}`}
            >
              {t(`category.${c}`)}
            </button>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <input
            type="date"
            value={day}
            max={today}
            onChange={(e) => setDay(e.target.value)}
            className="num w-full min-w-0 rounded-[10px] border border-hairline bg-background px-3 py-2 text-[16px] md:text-[14px]"
          />
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder={t("expenses.amount")}
            className="num w-full min-w-0 rounded-[10px] border border-hairline bg-background px-3 py-2 text-[16px] md:text-[14px]"
          />
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className="w-full min-w-0 rounded-[10px] border border-hairline bg-background px-3 py-2 text-[16px] md:text-[14px]"
          >
            {OFFER_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, EXPENSE_NOTE_MAX))}
          placeholder={t("expenses.note")}
          className="w-full rounded-[10px] border border-hairline bg-background px-3 py-2 text-[16px] md:text-[14px]"
        />
        <select
          value={orderId}
          onChange={(e) => setOrderId(e.target.value)}
          className="w-full rounded-[10px] border border-hairline bg-background px-3 py-2 text-[16px] md:text-[14px]"
        >
          <option value="">{t("expenses.noOrder")}</option>
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              #{o.number} · {o.title}
            </option>
          ))}
        </select>
        <FilePicker accept="image/png,image/jpeg,image/webp" onFiles={(files) => setFile(files[0] ?? null)} label={t("expenses.photo")} />
        {file ? <p className="num text-[12px] text-muted">{file.name}</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={submit} disabled={!dirty} className={saveButtonClass(dirty)}>
            {t("expenses.save")}
          </button>
          {!dirty && !saved ? <span className="text-[12px] text-muted">{t("expenses.needAmount")}</span> : null}
        </div>
        {error ? <p className="text-[12.5px] font-semibold leading-snug text-down">{t(`error.${error}`)}</p> : null}
        {saved && !error ? <p className="text-[12.5px] leading-snug text-up">{t("expenses.saved")}</p> : null}
        <p className="text-[12px] leading-snug text-muted">{t("expenses.photoHint")}</p>
      </div>

      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">{t("expenses.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-[12px] border border-hairline bg-card p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold">{t(`category.${row.category}`)}</div>
                  <div className="num text-[12px] text-muted">
                    {row.day}
                    {row.orderNumber !== null ? ` · #${row.orderNumber}` : ""}
                  </div>
                  {row.note ? <div className="text-[12.5px] leading-snug text-muted">{row.note}</div> : null}
                </div>
                <div className="num text-[14px] font-semibold">{row.amountLabel}</div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {row.photoUrl ? (
                  <a href={row.photoUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] underline">
                    {t("expenses.openPhoto")}
                  </a>
                ) : null}
                <button type="button" onClick={() => remove(row.id)} disabled={pending} className={ADMIN_BUTTON_DANGER}>
                  {confirmDelete === row.id ? t("expenses.removeConfirm") : t("expenses.remove")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Кнопка выгрузки живёт рядом: вынос данных — другое действие, чем взгляд на экран (CL). */
export function ExportLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className={ADMIN_BUTTON}>
      {label}
    </a>
  );
}
