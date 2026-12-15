"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { VoiceInput } from "@/components/voice/voice-input";
import { INPUT, LABEL } from "@/components/product/form-ui";

/**
 * Студия картинок товара (слайс GL): правка своего фото и создание с нуля, голосом или
 * текстом.
 *
 * Окно наполняет **обычную форму паспорта** — кадр появляется в ленте снимков, а
 * сохраняет его та же кнопка формы, что и всегда. Отправлять паспорт студия не умеет.
 *
 * Работа идёт до минуты, поэтому `POST` отвечает номером задания, а окно опрашивает
 * состояние раз в две секунды. `router.refresh()` в опросе **запрещён** (граница GA):
 * он сбрасывает кэш роутера и вызывает шторм префетчей.
 */
export type StudioResult = { url: string; w?: number; h?: number };

type Status = {
  jobId: string;
  status: "PENDING" | "NEEDS_CONFIRM" | "RUNNING" | "DONE" | "REFUSED" | "FAILED";
  note: string | null;
  changesProduct: boolean;
  verdict: "INTACT" | "CHANGED" | "UNCLEAR" | null;
  issues: string[];
  resultUrl: string | null;
  sourceUrl: string | null;
  failReason: string | null;
  remainingToday: number;
};

const POLL_MS = 2000;

export function ImageStudio({
  companyId,
  productId,
  photoIndex,
  sourceUrl,
  remaining,
  rights,
  onClose,
  onSaved,
  onReplace,
}: {
  companyId: string;
  productId: string;
  /** Номер кадра в паспорте: адрес источника сервер берёт из базы сам. */
  photoIndex: number | null;
  sourceUrl: string | null;
  remaining: number;
  /** Согласие на права дано в форме — иначе сохранять нечем (правило EK). */
  rights: boolean;
  onClose: () => void;
  onSaved: (photo: StudioResult) => void;
  onReplace: (photo: StudioResult) => void;
}) {
  const t = useTranslations("cabinetProducts.image");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(remaining);
  const [job, setJob] = useState<Status | null>(null);
  const timer = useRef<number | null>(null);

  const editing = photoIndex !== null;

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  function schedule(jobId: string) {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void poll(jobId), POLL_MS);
  }

  async function poll(jobId: string) {
    try {
      const res = await fetch(`/api/products/image/${jobId}`);
      const data = (await res.json().catch(() => ({}))) as Status & { error?: string };
      if (!res.ok) {
        setError(data.error ?? "failed");
        setBusy(false);
        return;
      }
      setJob(data);
      setLeft(data.remainingToday);
      if (data.status === "PENDING" || data.status === "RUNNING") schedule(jobId);
      else setBusy(false);
    } catch {
      setError("failed");
      setBusy(false);
    }
  }

  async function start(parentId?: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/products/image", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyId,
          productId,
          instruction,
          ...(parentId ? { parentId } : photoIndex !== null ? { photoIndex } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        jobId?: string;
        error?: string;
        remainingToday?: number;
      };
      if (!res.ok || !data.jobId) {
        setError(data.error ?? "failed");
        if (typeof data.remainingToday === "number") setLeft(data.remainingToday);
        setBusy(false);
        return;
      }
      setJob(null);
      setLeft(data.remainingToday ?? left);
      schedule(data.jobId);
    } catch {
      setError("failed");
      setBusy(false);
    }
  }

  async function confirm(jobId: string) {
    setError(null);
    setBusy(true);
    const res = await fetch(`/api/products/image/${jobId}/confirm`, { method: "POST" });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "failed");
      setBusy(false);
      return;
    }
    schedule(jobId);
  }

  async function save(jobId: string, mode: "add" | "replace") {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/products/image/${jobId}/save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rights: rights ? "1" : "" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        w?: number;
        h?: number;
        error?: string;
      };
      if (!res.ok || !data.url) {
        setError(data.error ?? "failed");
        setBusy(false);
        return;
      }
      const photo: StudioResult = { url: data.url, ...(data.w && data.h ? { w: data.w, h: data.h } : {}) };
      if (mode === "add") onSaved(photo);
      else onReplace(photo);
      onClose();
    } catch {
      setError("failed");
      setBusy(false);
    }
  }

  const working = busy || job?.status === "PENDING" || job?.status === "RUNNING";

  return (
    <div className="space-y-3 rounded-[14px] border border-hairline bg-bg-tint p-3">
      <div className="flex items-start justify-between gap-2">
        <span className={LABEL}>{editing ? t("titleEdit") : t("titleCreate")}</span>
        <button type="button" onClick={onClose} className="text-[12.5px] font-semibold text-accent">
          {t("close")}
        </button>
      </div>

      <p className="text-[12.5px] text-muted">{editing ? t("introEdit") : t("introCreate")}</p>
      <p className="text-[12.5px] font-semibold">{t("left", { count: left })}</p>

      <div className="space-y-2">
        <label className="block space-y-1">
          <span className={LABEL}>{t("task")}</span>
          <textarea
            value={instruction}
            rows={3}
            maxLength={600}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={editing ? t("taskPlaceholderEdit") : t("taskPlaceholderCreate")}
            className={INPUT}
          />
        </label>
        {/* Голос — существующая дверь распознавания, без правки текста ИИ (решение 2). */}
        <VoiceInput value={instruction} onChange={setInstruction} allowPolish={false} disabled={working} />
      </div>

      {!job || job.status === "REFUSED" || job.status === "FAILED" ? (
        <button
          type="button"
          disabled={working || instruction.trim().length === 0 || left <= 0}
          onClick={() => void start()}
          className={ADMIN_BUTTON}
        >
          {working ? t("working") : t("run")}
        </button>
      ) : null}
      {left <= 0 ? <p className="text-[12.5px] font-semibold text-down">{t("err.image_daily_limit")}</p> : null}

      {working ? <p className="text-[13px] font-semibold">{t("working")}</p> : null}

      {job?.status === "REFUSED" ? (
        <p className="text-[12.5px] font-semibold text-down">
          {t("refused")}
          {job.note ? ` ${job.note}` : ""}
        </p>
      ) : null}

      {job?.status === "FAILED" ? (
        <p className="text-[12.5px] font-semibold text-down">{t(`err.${job.failReason ?? "failed"}`)}</p>
      ) : null}

      {job?.status === "NEEDS_CONFIRM" ? (
        <div className="space-y-2 rounded-[12px] border border-hairline bg-card p-2">
          <p className="text-[12.5px] font-semibold">{t("changesProduct")}</p>
          {job.note ? <p className="text-[12.5px] text-muted">{job.note}</p> : null}
          <button type="button" disabled={busy} onClick={() => void confirm(job.jobId)} className={ADMIN_BUTTON_SECONDARY}>
            {t("doAnyway")}
          </button>
        </div>
      ) : null}

      {job?.status === "DONE" && job.resultUrl ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            {job.sourceUrl ? (
              <figure className="space-y-1">
                <figcaption className="text-[11px] uppercase tracking-[0.08em] text-muted">
                  {t("before")}
                </figcaption>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={job.sourceUrl} alt="" className="w-full rounded-md border border-hairline" />
              </figure>
            ) : null}
            <figure className="space-y-1">
              <figcaption className="text-[11px] uppercase tracking-[0.08em] text-muted">
                {t("after")}
              </figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={job.resultUrl} alt="" className="w-full rounded-md border border-hairline" />
            </figure>
          </div>

          <p className="text-[12.5px] font-semibold">
            {job.verdict ? t(`verdict.${job.verdict}`) : t("verdict.none")}
          </p>
          {job.issues.length > 0 ? (
            <ul className="list-disc space-y-1 ps-5 text-[12.5px] text-muted">
              {job.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}

          {!rights ? <p className="text-[12.5px] font-semibold text-down">{t("err.rights_required")}</p> : null}

          <div className="grid gap-2 sm:grid-cols-3">
            <button
              type="button"
              disabled={busy || !rights}
              onClick={() => void save(job.jobId, "add")}
              className={ADMIN_BUTTON}
            >
              {t("addPhoto")}
            </button>
            {editing ? (
              <button
                type="button"
                disabled={busy || !rights}
                onClick={() => void save(job.jobId, "replace")}
                className={ADMIN_BUTTON_SECONDARY}
              >
                {t("replacePhoto")}
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy || left <= 0}
              onClick={() => void start(job.jobId)}
              className={ADMIN_BUTTON_SECONDARY}
            >
              {t("again")}
            </button>
          </div>
          <p className="text-[11.5px] text-muted">{t("aiMarkNote")}</p>
        </div>
      ) : null}

      {error ? <p className="text-[12.5px] font-semibold text-down">{t(`err.${error}`)}</p> : null}
    </div>
  );
}
