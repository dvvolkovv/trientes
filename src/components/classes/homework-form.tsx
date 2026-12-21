"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ADMIN_BUTTON,
  ADMIN_BUTTON_QUIET,
  ADMIN_BUTTON_SECONDARY,
} from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";
import { FilePicker } from "@/components/common/file-picker";
import { VoiceInput } from "@/components/voice/voice-input";
import { HOMEWORK_BODY_CHARS, HOMEWORK_PHOTOS_MAX } from "@/lib/classes/homework";

/**
 * Форма домашнего задания (слайс HS).
 *
 * Отправляется **маршрутом**, а не серверным действием: действие файлов не принимает, а
 * список имён из браузера означал бы «припиши вот эти файлы» (дословно разбор FP).
 *
 * Голосом задание диктуется тем же компонентом, что везде (GJ), но в режиме «шагами»: так
 * просит ТЗ — «для задания ИИ раскладывает речь на понятные шаги».
 *
 * Видео нашим файлом не берём и говорим это словами: приватную отдачу делает Node без
 * `Range` (разборы DE и FP), ролик даётся **ссылкой**.
 */
export function HomeworkForm({
  slotId,
  recipients,
  quotaLeft,
  compact = false,
  onDone,
}: {
  slotId: string;
  /** Номера записей: выбранные в списке или вся живая группа. */
  recipients: string[];
  /** Сколько заданий сегодня ещё можно задать. Ноль — кнопка гаснет **со словами** (BG). */
  quotaLeft: number;
  compact?: boolean;
  onDone: (note: string) => void;
}) {
  const t = useTranslations("cabinetClasses.homework");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const blocked = quotaLeft <= 0 || recipients.length === 0;

  if (!open) {
    return (
      <div className={compact ? "" : "mb-3 rounded-[18px] border border-hairline bg-card p-3"}>
        {!compact ? <p className="mb-2 text-[12.5px] text-muted">{t("hint")}</p> : null}
        <button
          type="button"
          disabled={blocked}
          onClick={() => setOpen(true)}
          className={blocked ? ADMIN_BUTTON_QUIET : ADMIN_BUTTON}
        >
          <LineIcon name="book" className="me-2 h-4 w-4" />
          {compact ? t("giveSelected", { count: recipients.length }) : t("give")}
        </button>
        {quotaLeft <= 0 ? <p className="mt-2 text-[12px] text-muted">{t("quotaSpent")}</p> : null}
      </div>
    );
  }

  async function send() {
    setPending(true);
    setErr(null);
    try {
      const form = new FormData();
      form.set("slotId", slotId);
      form.set("body", body);
      if (link.trim()) form.set("link", link.trim());
      for (const id of recipients) form.append("bookingId", id);
      for (const f of files) form.append("file", f);
      const res = await fetch("/api/class-homework", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { error?: string; sent?: number; skipped?: number };
      if (!res.ok) {
        setErr(t(`err.${data.error ?? "failed"}`));
        return;
      }
      setOpen(false);
      setBody("");
      setLink("");
      setFiles([]);
      onDone(t("doneSent", { count: data.sent ?? 0, skipped: data.skipped ?? 0 }));
      router.refresh();
    } catch {
      setErr(t("err.failed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={compact ? "space-y-2" : "mb-3 space-y-2 rounded-[18px] border border-hairline bg-card p-3"}>
      <p className="text-[12.5px] text-muted">{t("toCount", { count: recipients.length })}</p>
      <textarea
        value={body}
        rows={4}
        maxLength={HOMEWORK_BODY_CHARS}
        onChange={(e) => {
          setBody(e.target.value);
          setErr(null);
        }}
        placeholder={t("placeholder")}
        className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
      />
      <VoiceInput value={body} onChange={setBody} disabled={pending} polishStyle="steps" />
      <input
        value={link}
        onChange={(e) => {
          setLink(e.target.value);
          setErr(null);
        }}
        inputMode="url"
        placeholder="https://"
        className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
      />
      <p className="text-[12px] text-muted">{t("linkHint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <FilePicker
          label={t("addPhoto")}
          accept="image/png,image/jpeg,image/webp"
          multiple
          disabled={pending || files.length >= HOMEWORK_PHOTOS_MAX}
          onFiles={(picked) =>
            setFiles((cur) => [...cur, ...Array.from(picked)].slice(0, HOMEWORK_PHOTOS_MAX))
          }
        />
        {files.length > 0 ? (
          <span className="num text-[12.5px] text-muted">{t("photosPicked", { count: files.length })}</span>
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={pending} className={ADMIN_BUTTON} onClick={() => void send()}>
          {t("send")}
        </button>
        <button
          type="button"
          disabled={pending}
          className={ADMIN_BUTTON_SECONDARY}
          onClick={() => {
            setOpen(false);
            setErr(null);
          }}
        >
          {t("cancel")}
        </button>
      </div>
      {err ? <p className="text-[12.5px] font-semibold text-down">{err}</p> : null}
    </div>
  );
}
