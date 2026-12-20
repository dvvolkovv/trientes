"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { closeAccountingPeriod, reopenAccountingPeriod } from "@/app/actions/accounting";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, saveButtonClass } from "@/lib/admin-ui";
import type { ClosedPeriodRow } from "@/lib/accounting/periods-read";

/**
 * Закрытие месяца бухгалтерии (слайс HO, ТЗ этапа 4).
 *
 * Закрытие не замораживает числа — оно запрещает менять факты периода (отмену чека и
 * правку книги монет), и это сказано на экране словами, а не спрятано в коде. Открыть
 * обратно можно: ошиблись — открывают с причиной, строка остаётся (BC, BV, DF).
 *
 * Кнопка тиха, пока закрывать нечего (правило GM); отказ стоит **у нажатой кнопки**, а не
 * внизу раздела — на телефоне нижняя строка оказывается за краем экрана (дефекты CL, EI).
 */
export function AccountingPeriodPanel({
  companyId,
  rows,
  closable,
  currentMonth,
  canWrite,
  monthLabels,
  closedAtText,
  reopenedAtText,
  snapshotText,
}: {
  companyId: string;
  rows: ClosedPeriodRow[];
  closable: string[];
  currentMonth: string;
  canWrite: boolean;
  /**
   * Подписи, посчитанные **сервером**: месяц словом (решение GK о датах), час закрытия в
   * поясе предприятия и сумма снимка в его валюте. Функции форматирования в клиентский
   * компонент не передаются вовсе — Next это прямо запрещает, и живой прогон поймал
   * ровно это: страница отдавала 500 (дефект класса BB и GG).
   */
  monthLabels: Record<string, string>;
  closedAtText: Record<string, string>;
  reopenedAtText: Record<string, string>;
  snapshotText: Record<string, string>;
}) {
  const t = useTranslations("cabinetAccounting");
  const router = useRouter();
  const [month, setMonth] = useState(closable[0] ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const [reopening, setReopening] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenError, setReopenError] = useState<string | null>(null);

  function submit() {
    setError(null);
    setDone(null);
    start(async () => {
      const res = await closeAccountingPeriod({ companyId, month, note });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setDone(res.month);
      setNote("");
      setMonth("");
      router.refresh();
    });
  }

  function submitReopen(target: string) {
    setReopenError(null);
    start(async () => {
      const res = await reopenAccountingPeriod({ companyId, month: target, reason: reopenReason });
      if (!res.ok) {
        setReopenError(res.reason);
        return;
      }
      setReopening(null);
      setReopenReason("");
      router.refresh();
    });
  }

  const live = rows.filter((r) => !r.reopenedAt);
  // Месяц, которого нет в карте подписей, показываем ключом: подпись — дело сервера, а
  // ключ читаем всегда (правило журнала «незнакомый код показываем, а не прячем»).
  const label = (month: string) => monthLabels[month] ?? month;

  return (
    <section className="mt-7">
      <h2 className="mb-2 text-[12px] uppercase tracking-[0.2em] text-muted">{t("period.heading")}</h2>
      <p className="mb-3 text-[12.5px] leading-snug text-muted">{t("period.hint")}</p>

      {canWrite ? (
        <div className="rounded-[12px] border border-hairline bg-card p-3">
          <label className="text-[12px] uppercase tracking-[0.14em] text-muted" htmlFor="accounting-month">
            {t("period.monthLabel")}
          </label>
          <select
            id="accounting-month"
            className="mt-1 w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setDone(null);
              setError(null);
            }}
          >
            <option value="">{t("period.monthNone")}</option>
            {closable.map((m) => (
              <option key={m} value={m}>
                {label(m)}
              </option>
            ))}
          </select>
          <p className="mt-2 text-[11.5px] leading-snug text-muted">
            {t("period.currentHint", { month: label(currentMonth) })}
          </p>

          <label className="mt-3 block text-[12px] uppercase tracking-[0.14em] text-muted" htmlFor="accounting-note">
            {t("period.noteLabel")}
          </label>
          <textarea
            id="accounting-note"
            className="mt-1 w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("period.notePlaceholder")}
          />

          <button
            type="button"
            className={`mt-3 ${saveButtonClass(month !== "")}`}
            onClick={submit}
            disabled={pending || month === ""}
          >
            {t("period.close")}
          </button>
          {error ? <p className="mt-2 text-[12.5px] text-down">{t(`period.error.${error}` as never)}</p> : null}
          {!error && done ? (
            <p className="mt-2 text-[12.5px] text-up">{t("period.closed", { month: label(done) })}</p>
          ) : null}
        </div>
      ) : (
        <p className="rounded-[12px] border border-hairline bg-card p-3 text-[12.5px] leading-snug text-muted">
          {t("period.readonly")}
        </p>
      )}

      {rows.length === 0 ? (
        <p className="mt-3 text-[12.5px] text-muted">{t("period.empty")}</p>
      ) : (
        <ul className="mt-3 grid grid-cols-1 gap-2">
          {rows.map((row) => (
            <li key={row.month} className="rounded-[12px] border border-hairline bg-card p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[14px] font-semibold">{label(row.month)}</span>
                <span className={`text-[11.5px] uppercase tracking-[0.14em] ${row.reopenedAt ? "text-muted" : "text-up"}`}>
                  {row.reopenedAt ? t("period.state.reopened") : t("period.state.closed")}
                </span>
              </div>
              <p className="mt-1 text-[12px] leading-snug text-muted">
                {t("period.closedBy", {
                  who: row.closedBy ?? t("period.someone"),
                  at: closedAtText[row.month] ?? "",
                })}
              </p>
              {row.note ? <p className="mt-1 text-[12.5px] leading-snug">{row.note}</p> : null}
              {snapshotText[row.month] ? (
                <p className="mt-1 text-[12px] leading-snug text-muted">{snapshotText[row.month]}</p>
              ) : null}

              {row.reopenedAt ? (
                <p className="mt-1 text-[12px] leading-snug text-muted">
                  {t("period.reopenedBy", {
                    who: row.reopenedBy ?? t("period.someone"),
                    at: reopenedAtText[row.month] ?? "",
                    reason: row.reopenReason ?? "—",
                  })}
                </p>
              ) : canWrite ? (
                reopening === row.month ? (
                  <div className="mt-2">
                    <label
                      className="text-[12px] uppercase tracking-[0.14em] text-muted"
                      htmlFor={`reopen-${row.month}`}
                    >
                      {t("period.reopenReasonLabel")}
                    </label>
                    <textarea
                      id={`reopen-${row.month}`}
                      className="mt-1 w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
                      rows={2}
                      value={reopenReason}
                      onChange={(e) => setReopenReason(e.target.value)}
                    />
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        className={ADMIN_BUTTON}
                        onClick={() => submitReopen(row.month)}
                        disabled={pending}
                      >
                        {t("period.reopenConfirm")}
                      </button>
                      <button
                        type="button"
                        className={ADMIN_BUTTON_SECONDARY}
                        onClick={() => {
                          setReopening(null);
                          setReopenError(null);
                        }}
                        disabled={pending}
                      >
                        {t("period.reopenCancel")}
                      </button>
                    </div>
                    {reopenError ? (
                      <p className="mt-2 text-[12.5px] text-down">{t(`period.error.${reopenError}` as never)}</p>
                    ) : null}
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`mt-2 ${ADMIN_BUTTON_SECONDARY}`}
                    onClick={() => {
                      setReopening(row.month);
                      setReopenReason("");
                      setReopenError(null);
                    }}
                  >
                    {t("period.reopen")}
                  </button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {live.length > 0 ? <p className="mt-3 text-[12px] leading-snug text-muted">{t("period.guardNote")}</p> : null}
    </section>
  );
}
