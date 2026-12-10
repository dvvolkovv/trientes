"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { clearStudentNote, setStudentNote } from "@/app/actions/classes";
import { STUDENT_NOTE_CHARS } from "@/lib/classes/roster";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Приватная заметка студии об ученике (слайс FL, решение B2).
 *
 * Строка одна на пару «предприятие × ученик» и правится: «берегите левое колено»
 * относится к человеку, а не к одному занятию. Убирают её своей кнопкой — пустой текст
 * отказывается, а не стирает молча (правило BW о двух дверях к одному состоянию).
 */
export function StudentNote({
  slotId,
  studentUserId,
  note,
}: {
  slotId: string;
  studentUserId: string;
  note: { body: string; author: string | null } | null;
}) {
  const t = useTranslations("cabinetClasses.note");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState(note?.body ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save() {
    start(async () => {
      const res = await setStudentNote({ slotId, studentUserId, body });
      if (res.ok) {
        setOpen(false);
        setErr(null);
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  function clear() {
    start(async () => {
      const res = await clearStudentNote({ slotId, studentUserId });
      if (res.ok) {
        setBody("");
        setOpen(false);
        setErr(null);
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  if (!open) {
    return (
      <div className="mt-2">
        {note ? (
          <div className="rounded-[14px] border border-hairline bg-bg-tint px-3 py-2">
            <p className="whitespace-pre-line text-[13px]">{note.body}</p>
            <p className="mt-1 text-[11.5px] text-muted">
              {note.author ? t("by", { who: `@${note.author}` }) : t("byUnknown")}
            </p>
          </div>
        ) : null}
        <button type="button" onClick={() => setOpen(true)} className={`${ADMIN_BUTTON_SECONDARY} mt-2`}>
          {note ? t("edit") : t("add")}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-2">
      <textarea
        value={body}
        rows={3}
        maxLength={STUDENT_NOTE_CHARS}
        onChange={(e) => {
          setBody(e.target.value);
          setErr(null);
        }}
        placeholder={t("placeholder")}
        className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
      />
      {/* Приватных от самого человека данных о человеке не бывает: Art. 15 даёт ему
          право получить заметку в выгрузке своих данных (FG), и обещать преподавателю
          приватность, которой у заметки нет, нельзя. */}
      <p className="text-[11.5px] text-muted">{t("privacy")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={pending} onClick={save} className={ADMIN_BUTTON}>
          {t("save")}
        </button>
        {note ? (
          <button type="button" disabled={pending} onClick={clear} className={ADMIN_BUTTON_SECONDARY}>
            {t("clear")}
          </button>
        ) : null}
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={ADMIN_BUTTON_SECONDARY}>
          {t("cancel")}
        </button>
      </div>
      {err ? <p className="text-[12.5px] font-semibold text-down">{err}</p> : null}
    </div>
  );
}
