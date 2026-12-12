"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  findRubricById,
  pathOf,
  rubricName,
  searchRubrics,
  sectionOf,
  MAX_PRODUCT_STYLES,
  type RubricNode,
} from "@/lib/rubrics/tree";
import { ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

/**
 * Выбор рубрики: поиск по слову → путь «раздел › направление» → стили (ТЗ: шаг 1 мастера).
 *
 * Поиск идёт по всем локалям названия, поэтому «yoga» находит «Йогу» на русском экране.
 * Выбор направления подставляет категорию каталога (её ставит сервер) и меняет состав
 * полей характеристик — то есть это решение, а не настройка, и стоит он первым.
 */
export function RubricPicker({
  tree,
  locale,
  rubricId,
  styleIds,
  onPick,
  onStyles,
  compact = false,
}: {
  tree: RubricNode[];
  locale: string;
  rubricId: string | null;
  styleIds: string[];
  onPick: (id: string | null) => void;
  onStyles: (ids: string[]) => void;
  /**
   * В мастере заголовок шага уже назвал, что спрашивается, и вторая подпись «Рубрика
   * занятия» давала одной вещи два имени (болезнь BQ, поймано живым прогоном FX).
   */
  compact?: boolean;
}) {
  const t = useTranslations("cabinetProducts");
  const [query, setQuery] = useState("");
  const chosen = useMemo(() => findRubricById(tree, rubricId), [tree, rubricId]);
  const hits = useMemo(() => searchRubrics(tree, query), [tree, query]);

  if (tree.length === 0) return null;

  const toggleStyle = (id: string) => {
    if (styleIds.includes(id)) onStyles(styleIds.filter((x) => x !== id));
    else if (styleIds.length < MAX_PRODUCT_STYLES) onStyles([...styleIds, id]);
  };

  return (
    <section className="space-y-2">
      {compact ? null : (
        <>
          <span className={LABEL}>{t("field.rubric")}</span>
          <span className="block text-[11px] text-muted">{t("rubricHint")}</span>
        </>
      )}

      {chosen ? (
        <div className="space-y-2 rounded-[18px] border border-accent bg-card p-3">
          <p className="text-sm font-semibold">{pathOf(tree, chosen, locale).join(" › ")}</p>
          {chosen.children.filter((s) => !s.archived || styleIds.includes(s.id)).length ? (
            <>
              <span className="block text-[11px] text-muted">{t("rubricStyles")}</span>
              <div className="flex flex-wrap gap-2">
                {chosen.children
                  .filter((s) => !s.archived || styleIds.includes(s.id))
                  .map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      aria-pressed={styleIds.includes(style.id)}
                      onClick={() => toggleStyle(style.id)}
                      className={`flex h-11 items-center rounded-full border px-4 text-[13px] font-semibold transition-colors ${
                        styleIds.includes(style.id) ? "border-accent bg-accent/15" : "border-hairline text-muted"
                      }`}
                    >
                      {rubricName(style.names, locale)}
                    </button>
                  ))}
              </div>
            </>
          ) : null}
          <button
            type="button"
            className={ADMIN_BUTTON_SECONDARY}
            onClick={() => {
              onPick(null);
              onStyles([]);
            }}
          >
            {t("rubricClear")}
          </button>
        </div>
      ) : (
        <>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("rubricSearch")}
            className={INPUT}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            {(query.trim().length >= 2
              ? hits
              : tree.flatMap((section) =>
                  section.children.filter((d) => !d.archived).map((direction) => ({ direction, section })),
                )
            )
              .slice(0, 24)
              .map(({ direction, section }) => (
                <button
                  key={direction.id}
                  type="button"
                  onClick={() => {
                    onPick(direction.id);
                    onStyles([]);
                    setQuery("");
                  }}
                  className={`${ADMIN_TILE_CHOICE} text-start`}
                >
                  <span className="font-medium min-w-0 break-words leading-snug">
                    {rubricName(direction.names, locale)}
                  </span>
                  <span className="text-[11px] text-muted">
                    {rubricName((sectionOf(tree, direction) ?? section).names, locale)}
                  </span>
                </button>
              ))}
          </div>
          {query.trim().length >= 2 && hits.length === 0 ? (
            <p className="text-[12px] text-muted">{t("rubricNothing")}</p>
          ) : null}
        </>
      )}
    </section>
  );
}
