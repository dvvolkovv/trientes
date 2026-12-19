"use client";

import { useRef, useState, useTransition } from "react";
import { FilePicker } from "@/components/common/file-picker";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  applyProductImport,
  cancelProductImport,
  setImportRowDecision,
  uploadProductImport,
} from "@/app/actions/product-import";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from "@/lib/products/import/rows";
import { CLOUD_FIELD_KEYS, KEPT_FIELD_KEYS } from "@/lib/products/publish";

export type ImportRowView = {
  id: string;
  lineNo: number;
  match: "SLUG" | "GTIN" | "SKU" | "NAME" | "NEW" | "ERROR";
  decision: "PENDING" | "ATTACH" | "CREATE" | "SKIP";
  name: string;
  sku: string;
  gtin: string;
  price: string;
  error: string | null;
  outcome: string | null;
  applied: boolean;
  productName: string | null;
  productSlug: string | null;
  candidates: { id: string; slug: string; name: string; score: number }[];
};

export type ImportBatchView = {
  id: string;
  fileName: string;
  status: "PARSED" | "APPLIED" | "CANCELLED";
  signed: boolean;
  rows: ImportRowView[];
};

/**
 * Пакет загрузки номенклатуры глазами продавца (ТЗ WPP 12.2), слайс DU.
 *
 * Один экран, а не мастер из шагов: файл, сводка, спорные строки, подпись. Шаги тут
 * были бы лишним щелчком — решения принимаются по таблице, и человек ходит по ней
 * взглядом, а не кнопкой «далее».
 */
export function ImportWizard({
  companyId,
  locale,
  batch,
  canPrice,
  listed,
}: {
  companyId: string;
  locale: string;
  batch: ImportBatchView | null;
  canPrice: boolean;
  listed: boolean;
}) {
  const t = useTranslations("cabinetImport");
  // Перечни «уходит в облако / остаётся в кабинете» берём там, где они уже написаны
  // (окно публикации одного паспорта, DH): одна вещь — одни слова, вторая копия
  // разошлась бы с первой.
  const tp = useTranslations("cabinetProducts");
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [pending, start] = useTransition();

  const rows = batch?.rows ?? [];
  const open = batch?.status === "PARSED";
  const counts = {
    attach: rows.filter((r) => r.decision === "ATTACH" && !r.applied).length,
    create: rows.filter((r) => r.decision === "CREATE" && !r.applied).length,
    pending: rows.filter((r) => r.decision === "PENDING").length,
    errors: rows.filter((r) => r.match === "ERROR").length,
    applied: rows.filter((r) => r.applied).length,
  };

  function pick(file: File | null) {
    if (!file) return;
    setError(null);
    if (file.size > MAX_IMPORT_BYTES) {
      setError("file_too_big");
      return;
    }
    start(async () => {
      // Файл читает браузер: у CSV нет приватного корня, и своего маршрута загрузки
      // ему не нужно (решение DU).
      const text = await file.text();
      const r = await uploadProductImport(companyId, file.name, text);
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      setConsent(false);
      router.refresh();
    });
  }

  function decide(rowId: string, decision: "ATTACH" | "CREATE" | "SKIP", productId?: string) {
    setError(null);
    start(async () => {
      const r = await setImportRowDecision(companyId, rowId, decision, productId ?? null);
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      router.refresh();
    });
  }

  function apply() {
    if (!batch) return;
    setError(null);
    start(async () => {
      const r = await applyProductImport(companyId, batch.id, consent);
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      router.refresh();
    });
  }

  function cancel() {
    if (!batch) return;
    setError(null);
    start(async () => {
      const r = await cancelProductImport(companyId, batch.id);
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      router.refresh();
    });
  }

  const nothingToApply = counts.attach + counts.create === 0;
  const blocked = !listed ? "notListed" : nothingToApply ? "nothing" : !consent ? "consent" : null;

  return (
    <div className="space-y-6">
      {/* Файл и шаблон */}
      <section className="rounded-[22px] border border-hairline bg-card p-4 space-y-3">
        <h2 className="text-sm font-semibold">{t("upload.heading")}</h2>
        <p className="text-[13px] text-muted">{t("upload.formatHint")}</p>
        <p className="text-[12px] text-muted">{t("upload.limits", { rows: MAX_IMPORT_ROWS, kb: Math.round(MAX_IMPORT_BYTES / 1024) })}</p>
        {!canPrice ? <p className="text-[12px] text-accent">{t("upload.noPrices")}</p> : null}
        <FilePicker
          label={t("upload.pick")}
          accept=".csv,text/csv,text/plain"
          disabled={pending || !listed}
          onFiles={(files) => pick(files[0] ?? null)}
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <a href={`/api/company-products/${companyId}/export?kind=template`} className={ADMIN_BUTTON_SECONDARY}>
            {t("template")}
          </a>
          <a href={`/api/company-products/${companyId}/export?kind=catalog`} className={ADMIN_BUTTON_SECONDARY}>
            {t("exportCatalog")}
          </a>
        </div>
        <p className="text-[12px] text-muted">{t("exportHint")}</p>
        <p className="text-[12px] text-muted">{t("upload.stockHint")}</p>
      </section>

      {error ? <p className="text-[13px] text-accent">{t(`error.${error}`)}</p> : null}

      {/* Справка по столбцам */}
      <details className="rounded-[22px] border border-hairline bg-card p-4">
        <summary className="text-sm font-semibold cursor-pointer">{t("columns.heading")}</summary>
        <p className="mt-2 text-[13px] text-muted">{t("columns.hint")}</p>
        <p className="mt-2 text-[13px] text-muted">{t("columns.attrHint")}</p>
      </details>

      {batch ? (
        <section className="rounded-[22px] border border-hairline bg-card p-4 space-y-3">
          <h2 className="text-sm font-semibold">{t("batch.heading")}</h2>
          <p className="text-[13px]">
            <span className="font-medium">{batch.fileName}</span>
            <span className="text-muted"> · {t(`batch.status.${batch.status}`)}</span>
          </p>
          <ul className="text-[13px] text-muted space-y-1">
            <li>{t("batch.attach", { count: counts.attach })}</li>
            <li>{t("batch.create", { count: counts.create })}</li>
            <li>{t("batch.pending", { count: counts.pending })}</li>
            <li>{t("batch.errors", { count: counts.errors })}</li>
            {counts.applied > 0 ? <li>{t("batch.applied", { count: counts.applied })}</li> : null}
          </ul>
          {open ? (
            <button type="button" onClick={cancel} disabled={pending} className={ADMIN_BUTTON_DANGER}>
              {t("batch.cancel")}
            </button>
          ) : null}
        </section>
      ) : (
        <p className="text-[13px] text-muted">{t("empty")}</p>
      )}

      {/* Строки */}
      {rows.length > 0 ? (
        <section className="space-y-2">
          {rows.map((row) => (
            <article key={row.id} className="rounded-[18px] border border-hairline bg-card p-3 space-y-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="num text-[12px] text-muted">{t("row.line", { line: row.lineNo })}</span>
                <span className="text-[14px] font-medium break-words">{row.name || "—"}</span>
                {row.gtin ? <span className="num text-[12px] text-muted">{row.gtin}</span> : null}
                {row.sku ? <span className="text-[12px] text-muted">{row.sku}</span> : null}
                {row.price ? <span className="num text-[12px] text-muted">{row.price}</span> : null}
              </div>
              <p className="text-[12px] text-muted">
                {t(`match.${row.match}`)}
                {row.productSlug ? (
                  <>
                    {" · "}
                    <Link href={`/${locale}/product/${row.productSlug}`} className="text-accent">
                      {row.productName ?? row.productSlug}
                    </Link>
                  </>
                ) : null}
              </p>
              {row.error ? <p className="text-[12px] text-accent">{t(`error.${row.error}`)}</p> : null}
              {/* Незнакомый исход показываем как есть: пакет неизменяем, и строка старого
                  вида должна остаться читаемой (правило журнала BE). */}
              {row.applied && row.outcome ? (
                <p className="text-[12px] text-up">
                  {t.has(`outcome.${row.outcome}`) ? t(`outcome.${row.outcome}`) : row.outcome}
                </p>
              ) : null}

              {/* Спорная строка: решает человек (ТЗ 12.2) */}
              {open && !row.applied && row.match === "NAME" ? (
                <div className="space-y-2">
                  <p className="text-[12px] text-muted">{t("row.disputed")}</p>
                  {row.candidates.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => decide(row.id, "ATTACH", c.id)}
                      disabled={pending}
                      className={ADMIN_BUTTON_SECONDARY}
                    >
                      {t("row.attachTo", { name: c.name })}
                    </button>
                  ))}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button type="button" onClick={() => decide(row.id, "CREATE")} disabled={pending} className={ADMIN_BUTTON_SECONDARY}>
                      {t("row.create")}
                    </button>
                    <button type="button" onClick={() => decide(row.id, "SKIP")} disabled={pending} className={ADMIN_BUTTON_SECONDARY}>
                      {t("row.skip")}
                    </button>
                  </div>
                  <p className="text-[12px] text-muted">{t(`decision.${row.decision}`)}</p>
                </div>
              ) : null}

              {open && !row.applied && row.match !== "NAME" && row.match !== "ERROR" ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[12px] text-muted">{t(`decision.${row.decision}`)}</span>
                  {row.decision === "SKIP" ? null : (
                    <button type="button" onClick={() => decide(row.id, "SKIP")} disabled={pending} className="text-[12px] text-accent underline-offset-2 hover:underline">
                      {t("row.skip")}
                    </button>
                  )}
                </div>
              ) : null}
            </article>
          ))}
        </section>
      ) : null}

      {/* Одно предупреждение и одна подпись на пакет (ТЗ 12.2) */}
      {open ? (
        <section className="rounded-[22px] border border-hairline bg-card p-4 space-y-3">
          <h2 className="text-sm font-semibold">{t("consent.heading")}</h2>
          <p className="text-[13px]">{t("consent.text")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <h3 className="text-[13px] font-semibold mb-1">{tp("publish.cloudHeading")}</h3>
              <ul className="list-disc list-inside text-[12px] text-muted space-y-1">
                {CLOUD_FIELD_KEYS.map((key) => (
                  <li key={key}>{tp(`publish.cloudField.${key}`)}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-[13px] font-semibold mb-1">{tp("publish.keptHeading")}</h3>
              <ul className="list-disc list-inside text-[12px] text-muted space-y-1">
                {KEPT_FIELD_KEYS.map((key) => (
                  <li key={key}>{tp(`publish.keptField.${key}`)}</li>
                ))}
              </ul>
            </div>
          </div>
          {/* Созданные строки останутся черновиками: кадра в таблице не бывает, и сказать
              это надо до нажатия, а не после (правило BG). */}
          {counts.create > 0 ? <p className="text-[13px] text-muted">{t("consent.draftsHint", { count: counts.create })}</p> : null}
          <label className="flex items-start gap-3 text-[13px]">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
            <span>{t("consent.label")}</span>
          </label>
          <button type="button" onClick={apply} disabled={pending || Boolean(blocked)} className={ADMIN_BUTTON}>
            {pending ? t("consent.applying") : t("consent.apply")}
          </button>
          {blocked ? <p className="text-[12px] text-muted">{t(`consent.blocked.${blocked}`)}</p> : null}
        </section>
      ) : null}
    </div>
  );
}
