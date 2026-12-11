"use client";

import { useId } from "react";
import type { PresetKey } from "@/lib/staff/presets";
import { ADMIN_LEVEL_TILE, adminChoiceLook } from "@/lib/admin-ui";

export type Level = "VIEW" | "HANDLE" | "APPROVE";
/** Очередь → уровень; `null` значит «нет доступа»: запрет по умолчанию. */
export type MatrixValue = Record<string, Level | null>;

export type MatrixLabels = {
  queues: Record<string, string>;
  levels: Record<string, string>;
  noneLevel: string;
  presetsLabel: string;
  presets: Record<PresetKey, string>;
  presetsHint: string;
};

const LEVELS: (Level | null)[] = [null, "VIEW", "HANDLE", "APPROVE"];

/**
 * Выбор уровня по очередям: на каждую очередь — свой блок с четырьмя плитками.
 *
 * Прежде это была таблица «очередь × уровень» с радиокнопками в ячейках, и на
 * телефоне она **молча прятала колонку «одобряет»**: живой замер 11.12.2026 дал
 * таблицу 465 px в окне 292 px при ширине экрана 390 — за правым краем
 * оставались «обрабатывает» и «одобряет», а на 320 и 280 px видны были только
 * «нет» и первая колонка. Прокрутка вбок жила внутри рамки и ничем себя не
 * объявляла, поэтому владелец, выдавая права с телефона, видел три уровня из
 * четырёх и отметил средний — сотрудник получил «обрабатывает» вместо
 * «одобряет» и не мог принять ни одного решения. Жалоба дословно: «этой опции
 * нету в списке».
 *
 * Поэтому плитки в сетке, а не колонки в таблице: сетка переносит их вниз, и
 * боковой прокрутки на экране не остаётся вовсе (то же решение и та же причина,
 * что у плиток фильтра и у выбора типа точки в слайсе BM). Радиокнопка остаётся
 * под плиткой — уровни не складываются, и группа читается с экрана читалкой.
 */
export function GrantMatrix({
  value,
  onChange,
  labels,
  presets,
}: {
  value: MatrixValue;
  onChange: (next: MatrixValue) => void;
  labels: MatrixLabels;
  /** Готовые должности заполняют матрицу целиком; после них галочки правятся руками. */
  presets?: { key: PresetKey; levels: MatrixValue }[];
}) {
  const queues = Object.keys(labels.queues);
  // Матрица бывает на странице не одна (форма приглашения плюс строки
  // сотрудников в правке): без своей приставки группы радио склеились бы, и
  // нажатие в одной форме снимало бы отметку в другой.
  const group = useId();

  return (
    <div className="mb-3">
      {presets && presets.length > 0 ? (
        <div className="mb-3">
          <div className="mb-1.5 text-[9.5px] uppercase tracking-[0.15em] text-muted">
            {labels.presetsLabel}
          </div>
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => onChange(p.levels)}
                className="rounded-full border border-hairline bg-card px-3.5 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted hover:bg-card-alt"
              >
                {labels.presets[p.key]}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-muted">{labels.presetsHint}</p>
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5">
        {queues.map((queue) => (
          <fieldset key={queue} className="rounded-[18px] border border-hairline bg-bg-tint p-3">
            <legend className="px-1 text-[12px] font-semibold text-foreground">
              {labels.queues[queue]}
            </legend>
            <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {LEVELS.map((level) => {
                const active = (value[queue] ?? null) === level;
                const look = adminChoiceLook(null, active);
                const text = level === null ? labels.noneLevel : labels.levels[level];
                return (
                  <label
                    key={level ?? "none"}
                    className={`${ADMIN_LEVEL_TILE} ${look.className} cursor-pointer`}
                  >
                    <input
                      type="radio"
                      name={`${group}-${queue}`}
                      checked={active}
                      onChange={() => onChange({ ...value, [queue]: level })}
                      className="sr-only"
                    />
                    <span className="text-center text-[11.5px] font-semibold leading-tight">
                      {text}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
}
