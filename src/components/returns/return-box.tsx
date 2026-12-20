"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE, adminChoiceLook } from "@/lib/admin-ui";
import { FilePicker } from "@/components/common/file-picker";
import { VoiceInput } from "@/components/voice/voice-input";
import { openReturnDispute, openReturnRequest } from "@/app/actions/returns";
import {
  RETURN_COMMENT_MAX,
  RETURN_PHOTOS_MAX,
  RETURN_REASONS,
  canOpenDispute,
  type ReturnState,
} from "@/lib/returns/rules";
import type { ReturnReason } from "@prisma/client";

export type ReturnBoxView = {
  saleId: string;
  locale: string;
  /** Можно ли подать заявку; причина — словами, а не молчанием (правило BG). */
  blocker: string | null;
  windowUntil: string | null;
  windowDays: number | null;
  termsHref: string | null;
  consumerBody: string | null;
  request: {
    id: string;
    state: ReturnState;
    reason: ReturnReason;
    comment: string | null;
    photos: { url: string }[];
    requestedAt: string;
    respondBy: string;
    decisionNote: string | null;
    disputeNote: string | null;
  } | null;
};

/**
 * Возврат глазами покупателя (слайс HN). Стоит на странице его чека: кнопка на билете
 * или в списке была бы дверью для того, кому чек переслали (решения DI, CK).
 *
 * Денег платформа не возвращает — об этом стоит строка, а не молчание (правило BN).
 */
export function ReturnBox({ view }: { view: ReturnBoxView }) {
  const t = useTranslations("returns");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReturnReason | null>(null);
  const [comment, setComment] = useState("");
  const [photos, setPhotos] = useState<{ url: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Отказ загрузки стоит у самой кнопки фото: внизу формы он на телефоне за краем
  // экрана (дефекты CL, EI, GG), а нажатие было здесь.
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const req = view.request;
  const canDispute = req ? canOpenDispute(req.state).ok : false;

  async function upload(files: FileList) {
    setUploadError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.set("saleId", view.saleId);
      for (const f of Array.from(files).slice(0, RETURN_PHOTOS_MAX - photos.length)) form.append("file", f);
      const res = await fetch("/api/return-photo/upload", { method: "POST", body: form });
      const json = (await res.json()) as { urls?: string[]; error?: string };
      if (!res.ok || !json.urls) {
        setUploadError(t("uploadFailed", { reason: t(`error.${json.error ?? "failed"}`) }));
        return;
      }
      setPhotos((prev) => [...prev, ...json.urls!.map((url) => ({ url }))].slice(0, RETURN_PHOTOS_MAX));
    } catch {
      setUploadError(t("uploadFailed", { reason: t("error.failed") }));
    } finally {
      setUploading(false);
    }
  }

  function submit() {
    setError(null);
    start(async () => {
      const res = await openReturnRequest(view.saleId, { reason, comment, photos });
      if (!res.ok) {
        setError(t(`error.${res.reason}`));
        return;
      }
      setOpen(false);
    });
  }

  function dispute() {
    setError(null);
    start(async () => {
      const res = await openReturnDispute(req!.id);
      if (!res.ok) setError(t(`error.${res.reason}`));
    });
  }

  return (
    <section className="mt-5 rounded-[18px] border border-hairline bg-card p-4">
      <h2 className="text-[14px] font-semibold">{t("title")}</h2>

      {req ? (
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-[12.5px] font-semibold">{t(`state.${req.state}`)}</p>
          <p className="text-[12px] text-muted">
            {t("yourReason", { reason: t(`reason.${req.reason}`) })}
          </p>
          {req.comment ? <p className="whitespace-pre-wrap text-[12.5px]">{req.comment}</p> : null}
          {req.photos.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {req.photos.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.url} src={p.url} alt="" className="h-20 w-20 rounded-[10px] object-cover" />
              ))}
            </div>
          ) : null}
          {req.state === "waiting" ? (
            <p className="text-[12px] text-muted">{t("respondBy", { date: req.respondBy })}</p>
          ) : null}
          {req.state === "overdue" ? (
            <p className="text-[12px] text-muted">{t("respondByOverdue", { date: req.respondBy })}</p>
          ) : null}
          {req.decisionNote ? (
            <p className="rounded-[12px] bg-card-alt p-3 text-[12.5px]">
              <span className="text-muted">{t("sellerSaid")} </span>
              {req.decisionNote}
            </p>
          ) : null}
          {req.disputeNote ? (
            <p className="rounded-[12px] bg-card-alt p-3 text-[12.5px]">
              <span className="text-muted">{t("platformSaid")} </span>
              {req.disputeNote}
            </p>
          ) : null}
          {canDispute ? (
            <button type="button" onClick={dispute} disabled={pending} className={`${ADMIN_BUTTON} mt-1`}>
              {t("openDispute")}
            </button>
          ) : null}
          {req.state === "dispute" ? <p className="text-[12px] text-muted">{t("disputeWaiting")}</p> : null}
          {view.consumerBody ? (
            <p className="whitespace-pre-wrap text-[11.5px] text-muted">
              {t("consumerBody")} {view.consumerBody}
            </p>
          ) : null}
        </div>
      ) : view.blocker ? (
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-[12.5px] text-muted">{t(`blocked.${view.blocker}`)}</p>
          {view.blocker === "no_window" || view.blocker === "window_closed" ? (
            <Link href={`/${view.locale}/cabinet/messages`} className="text-[12px] text-accent underline">
              {t("writeToStore")}
            </Link>
          ) : null}
        </div>
      ) : !open ? (
        <div className="mt-2 flex flex-col gap-2">
          {view.windowUntil ? (
            <p className="text-[12px] text-muted">{t("windowUntil", { date: view.windowUntil })}</p>
          ) : null}
          <button type="button" onClick={() => setOpen(true)} className={ADMIN_BUTTON}>
            {t("open")}
          </button>
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {RETURN_REASONS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setReason(key)}
                className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, reason === key).className}`}
              >
                {t(`reason.${key}`)}
              </button>
            ))}
          </div>

          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value.slice(0, RETURN_COMMENT_MAX))}
            placeholder={t("commentPlaceholder")}
            rows={4}
            className="w-full rounded-[14px] border border-hairline bg-card-alt p-3 text-[13px] outline-none focus:border-accent/60"
          />
          <VoiceInput value={comment} onChange={setComment} disabled={pending || uploading} />

          <div className="flex flex-wrap items-center gap-2">
            <FilePicker
              label={uploading ? t("uploading") : t("addPhoto")}
              accept="image/png,image/jpeg,image/webp"
              multiple
              disabled={uploading || photos.length >= RETURN_PHOTOS_MAX}
              onFiles={(files) => void upload(files)}
              className={ADMIN_BUTTON_SECONDARY}
            />
            {photos.length > 0 ? (
              <span className="text-[11.5px] text-muted">{t("photoCount", { count: photos.length })}</span>
            ) : null}
          </div>
          {uploadError ? (
            <p className="text-[12px] font-semibold text-destructive">{uploadError}</p>
          ) : null}
          {photos.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {photos.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.url} src={p.url} alt="" className="h-20 w-20 rounded-[10px] object-cover" />
              ))}
            </div>
          ) : null}

          <p className="text-[11.5px] text-muted">{t("moneyNote")}</p>
          {view.termsHref ? (
            <Link href={view.termsHref} className="text-[12px] text-accent underline">
              {t("readTerms")}
            </Link>
          ) : null}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" onClick={submit} disabled={pending || !reason} className={ADMIN_BUTTON}>
              {pending ? t("sending") : t("send")}
            </button>
            <button type="button" onClick={() => setOpen(false)} className={ADMIN_BUTTON_SECONDARY}>
              {t("cancel")}
            </button>
          </div>
          {!reason ? <p className="text-[11.5px] text-muted">{t("pickReason")}</p> : null}
        </div>
      )}

      {error ? <p className="mt-2 text-[12px] font-semibold text-destructive">{error}</p> : null}
    </section>
  );
}
