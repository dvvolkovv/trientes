"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { LineIcon } from "@/components/icons/line-icon";
import { setHomeworkDone } from "@/app/actions/class-homework";
import type { HomeworkView } from "@/lib/classes/homework";

/**
 * Домашнее задание внутри сообщения нитки (слайс HS).
 *
 * Отметку ставит **ученик** и может её снять — нажатие той же кнопки (прецеденты AX об
 * оценке монеты и HQ о похвале): это его слово о своей работе, и промах пальцем не должен
 * держаться вечно. Преподаватель видит состояние и кнопки не имеет: `mine` у его
 * сообщения истинно, а отмечать за ученика нечего (правило BI).
 */
export function HomeworkBlock({
  homework,
  mine,
  onChanged,
}: {
  homework: HomeworkView & { taskId: string; done: boolean };
  /** Сообщение моё — значит, я и есть автор задания: отмечать мне нечего. */
  mine: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("cabinetClasses.homework");
  const [done, setDone] = useState(homework.done);
  const [pending, start] = useTransition();

  return (
    <div className="mt-2 rounded-[14px] border border-hairline bg-bg-tint p-3">
      <p className="mb-1 text-[11px] uppercase tracking-wider text-muted">
        {homework.toGroup ? t("fromTeacherGroup") : t("fromTeacher")}
      </p>
      {homework.linkUrl ? (
        <a
          href={homework.linkUrl}
          target="_blank"
          rel="nofollow noopener noreferrer"
          className="mb-2 block break-all text-[13px] text-accent"
        >
          {homework.linkUrl}
        </a>
      ) : null}
      {homework.photos.length > 0 ? (
        <div className="mb-2 grid grid-cols-2 gap-2">
          {homework.photos.map((p) => (
            // Фото отдаёт маршрут с проверкой, а не nginx: материалы занятия приватны.
            // eslint-disable-next-line @next/next/no-img-element
            <img key={p.url} src={p.url} alt={p.filename} className="w-full rounded-[10px] border border-hairline" />
          ))}
        </div>
      ) : null}
      {mine ? (
        <p className="num text-[12.5px] text-muted">{done ? t("doneByStudent") : t("notDoneYet")}</p>
      ) : (
        <button
          type="button"
          disabled={pending}
          className={CARD_ACTION}
          onClick={() =>
            start(async () => {
              const next = !done;
              const res = await setHomeworkDone(homework.taskId, next);
              if (res.ok) {
                setDone(res.done);
                onChanged();
              }
            })
          }
        >
          <LineIcon name="check" className="me-2 h-4 w-4" />
          {done ? t("undo") : t("markDone")}
        </button>
      )}
    </div>
  );
}
