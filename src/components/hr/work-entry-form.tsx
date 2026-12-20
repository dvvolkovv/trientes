"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { saveWorkEntry, removeWorkEntry } from "@/app/actions/work-entries";
import { parseDuration, WORK_NOTE_MAX } from "@/lib/hr/timesheet";
import { ADMIN_BUTTON_DANGER, saveButtonClass } from "@/lib/admin-ui";

/**
 * Отметка рабочего времени за день (слайс HL).
 *
 * Поле длительности одно: человек у стойки набирает то, чем меряет сам — «1,5» часа или
 * «90» минут (`parseDuration`). Два поля «часы» и «минуты» заставляли бы его переводить
 * одно в другое руками.
 *
 * Кнопка тиха, пока менять нечего (правило GM), отказ стоит у самой кнопки, а не внизу
 * раздела: на телефоне нижняя строка оказывается за краем экрана (дефекты CL, EI).
 */
export function WorkEntryForm({
  companyId,
  userId,
  month,
  days,
  existing,
}: {
  companyId: string;
  userId: string;
  month: string;
  /** Дни месяца `YYYY-MM-DD` — отметка ставится только внутри показанного месяца. */
  days: readonly string[];
  /** Уже проставленные отметки: день → минуты и примечание. */
  existing: Record<string, { minutes: number; note: string | null }>;
}) {
  const t = useTranslations("cabinetTimesheet");
  const router = useRouter();
  const [day, setDay] = useState(days[0] ?? "");
  const [duration, setDuration] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // «Сохранено» и «Отметка убрана» — разные факты: одно слово на оба читалось бы как
  // подпись-ложь после удаления (правило AI, живой прогон HL).
  const [saved, setSaved] = useState<null | "saved" | "removed">(null);
  const [pending, start] = useTransition();

  const current = existing[day];
  const minutes = parseDuration(duration);
  const dirty = duration.trim().length > 0;

  function pickDay(next: string) {
    setDay(next);
    setError(null);
    setSaved(null);
    const already = existing[next];
    setDuration(already ? String(already.minutes) : "");
    setNote(already?.note ?? "");
  }

  function submit() {
    setError(null);
    setSaved(null);
    if (minutes === null) {
      setError("minutes_invalid");
      return;
    }
    start(async () => {
      const res = await saveWorkEntry({ companyId, userId, month, day, minutes, note });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setSaved("saved");
      router.refresh();
    });
  }

  function remove() {
    setError(null);
    setSaved(null);
    start(async () => {
      const res = await removeWorkEntry({ companyId, userId, day });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setDuration("");
      setNote("");
      setSaved("removed");
      router.refresh();
    });
  }

  return (
    <div className="mt-3 rounded-[12px] border border-hairline bg-bg p-3">
      {/* Заголовок несёт раскрытие снаружи — второй здесь читался бы как повтор одного
          и того же (правило CV). */}
      <p className="text-[11.5px] leading-snug text-muted">{t("entry.hint")}</p>

      <div className="mt-2 flex flex-col gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] uppercase tracking-[0.14em] text-muted">{t("entry.day")}</span>
          <select
            className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
            value={day}
            onChange={(e) => pickDay(e.target.value)}
          >
            {days.map((d) => (
              <option key={d} value={d}>
                {d}
                {existing[d] ? ` · ${existing[d].minutes}` : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] uppercase tracking-[0.14em] text-muted">{t("entry.duration")}</span>
          <input
            className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
            inputMode="decimal"
            placeholder={t("entry.durationPlaceholder")}
            value={duration}
            onChange={(e) => {
              setDuration(e.target.value);
              setSaved(null);
            }}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] uppercase tracking-[0.14em] text-muted">{t("entry.note")}</span>
          <input
            className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
            maxLength={WORK_NOTE_MAX}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setSaved(null);
            }}
          />
        </label>
      </div>

      {minutes !== null ? (
        <p className="mt-2 text-[11.5px] leading-snug text-muted">
          {t("entry.preview", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={saveButtonClass(dirty)} onClick={submit} disabled={pending || !dirty}>
          {t("entry.save")}
        </button>
        {current ? (
          <button type="button" className={ADMIN_BUTTON_DANGER} onClick={remove} disabled={pending}>
            {t("entry.remove")}
          </button>
        ) : null}
      </div>

      {error ? <p className="mt-2 text-[12.5px] leading-snug text-down">{t(`error.${error}` as never)}</p> : null}
      {saved && !error ? (
        <p className="mt-2 text-[12.5px] leading-snug text-up">
          {saved === "removed" ? t("entry.removed") : t("entry.saved")}
        </p>
      ) : null}
    </div>
  );
}
