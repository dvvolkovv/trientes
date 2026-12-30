"use client";

import { formatTcc, productTcc } from "@/lib/classification/tcc";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  branchTree,
  findRubricById,
  maxStylesFor,
  pathOf,
  productClassification,
  rubricName,
  searchRubrics,
  type RubricBranch,
  type RubricNode,
} from "@/lib/rubrics/tree";
import { RubricPropose } from "@/components/product/rubric-propose";
import { ADMIN_BUTTON_SECONDARY, ADMIN_PILL, ADMIN_TILE_CHOICE, adminChoiceLook } from "@/lib/admin-ui";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

/**
 * Выбор рубрики: поиск по слову, разделы плитками → направления → виды, путь крошками
 * (решение владельца 29.12: «сразу поиск и плитки»). Одна разметка на товар и занятие —
 * разница только в ветке дерева, из которой выбирают (слайс JR).
 *
 * Поиск идёт по всем локалям названия, поэтому «yoga» находит «Йогу» на русском экране.
 * Выбор направления подставляет категорию каталога (её ставит сервер) и меняет состав
 * полей характеристик — то есть это решение, а не настройка, и стоит он первым.
 *
 * `fallback` — общий раздел каталога для того, чего в дереве нет: позиция обязана встать
 * в каталог всегда, а новую ветку продавец предлагает модератору (`propose`, слайс JS).
 */
export function RubricPicker({
  tree: fullTree,
  branch,
  locale,
  rubricId,
  styleIds,
  onPick,
  onStyles,
  compact = false,
  fallback,
  propose,
}: {
  tree: RubricNode[];
  branch: RubricBranch;
  locale: string;
  rubricId: string | null;
  styleIds: string[];
  onPick: (id: string | null, categoryKey: string | null) => void;
  onStyles: (ids: string[]) => void;
  /**
   * В мастере заголовок шага уже назвал, что спрашивается, и вторая подпись «Рубрика
   * занятия» давала одной вещи два имени (болезнь BQ, поймано живым прогоном FX).
   */
  compact?: boolean;
  fallback?: ReactNode;
  /** Предприятие и позиция для «предложить ветку» (слайс JS); нет — двери нет. */
  propose?: { companyId: string; productId: string | null } | null;
}) {
  const t = useTranslations("cabinetProducts");
  const tree = useMemo(() => branchTree(fullTree, branch), [fullTree, branch]);
  const [query, setQuery] = useState("");
  const [sectionId, setSectionId] = useState<string | null>(null);
  // Уже стоящее направление ищем по всему дереву: правка не должна терять рубрику,
  // привязанную до смены типа (её снимает продавец, а не экран).
  const chosen = useMemo(() => findRubricById(fullTree, rubricId), [fullTree, rubricId]);
  const hits = useMemo(() => searchRubrics(tree, query), [tree, query]);
  const max = maxStylesFor(branch);
  // Коды GS1 GPC и UNSPSC подставляются сами — ближайшие вверх по дереву (слайс JU).
  const codes = useMemo(() => {
    const byId = new Map<string, RubricNode>();
    const walk = (nodes: RubricNode[]) => nodes.forEach((n) => { byId.set(n.id, n); walk(n.children); });
    walk(fullTree);
    // Свой код класса Trientes (слайс JV) — тем же правилом, что карточка и API.
    return { ...productClassification(rubricId, styleIds, byId), tcc: productTcc(rubricId, styleIds, null, byId) };
  }, [fullTree, rubricId, styleIds]);

  if (tree.length === 0 && !chosen) return fallback ? <>{fallback}</> : null;

  const toggleStyle = (id: string) => {
    if (styleIds.includes(id)) onStyles(styleIds.filter((x) => x !== id));
    else if (max === 1) onStyles([id]);
    else if (styleIds.length < max) onStyles([...styleIds, id]);
  };

  const pickDirection = (direction: RubricNode, styleId?: string) => {
    onPick(direction.id, direction.categoryKey);
    onStyles(styleId ? [styleId] : []);
    setQuery("");
    setSectionId(null);
  };

  const openSection = sectionId ? tree.find((s) => s.id === sectionId) ?? null : null;
  const searching = query.trim().length >= 2;

  return (
    <section className="space-y-2">
      {compact ? null : (
        <>
          <span className={LABEL}>{t(branch === "GOODS" ? "field.rubricGoods" : "field.rubric")}</span>
          <span className="block text-[11px] text-muted">{t(branch === "GOODS" ? "rubricHintGoods" : "rubricHint")}</span>
        </>
      )}

      {chosen ? (
        <div className="space-y-2 rounded-[18px] border border-accent bg-card p-3">
          <p className="text-sm font-semibold break-words">{pathOf(fullTree, chosen, locale).join(" › ")}</p>
          {chosen.children.filter((s) => !s.archived || styleIds.includes(s.id)).length ? (
            <>
              <span className="block text-[11px] text-muted">{t(max === 1 ? "rubricKind" : "rubricStyles")}</span>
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
          {codes.tcc || codes.gpc || codes.unspsc ? (
            <p className="num text-[12px] text-muted">
              {[codes.tcc ? `Trientes ${formatTcc(codes.tcc)}` : null, codes.gpc ? `GPC ${codes.gpc}` : null, codes.unspsc ? `UNSPSC ${codes.unspsc}` : null].filter(Boolean).join(" · ")}
              <span className="block font-sans text-[11px]">{t("rubricCodesHint")}</span>
            </p>
          ) : null}
          <button
            type="button"
            className={ADMIN_BUTTON_SECONDARY}
            onClick={() => {
              onPick(null, null);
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
            placeholder={t(branch === "GOODS" ? "rubricSearchGoods" : "rubricSearch")}
            className={INPUT}
          />

          {searching ? (
            hits.length ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {hits.map(({ direction, section, style }) => (
                  <button
                    key={`${direction.id}:${style?.id ?? ""}`}
                    type="button"
                    onClick={() => pickDirection(direction, style?.id)}
                    className={`${ADMIN_TILE_CHOICE} text-start`}
                  >
                    <span className="font-medium min-w-0 break-words leading-snug">
                      {rubricName((style ?? direction).names, locale)}
                    </span>
                    <span className="text-[11px] text-muted break-words">
                      {[section, ...(style ? [direction] : [])].map((n) => rubricName(n.names, locale)).join(" › ")}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-muted">{t(branch === "GOODS" ? "rubricNothingGoods" : "rubricNothing")}</p>
            )
          ) : (
            <>
              {/* Крошки: «все разделы › раздел». Плитки — один уровень за раз. */}
              {openSection ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}
                    onClick={() => setSectionId(null)}
                  >
                    {t("rubricAllSections")}
                  </button>
                  <span className={`${ADMIN_PILL} ${adminChoiceLook(null, true).className}`}>
                    {rubricName(openSection.names, locale)}
                  </span>
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(openSection ? openSection.children.filter((d) => !d.archived) : tree.filter((s) => !s.archived)).map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => (openSection ? pickDirection(node) : setSectionId(node.id))}
                    className={`${ADMIN_TILE_CHOICE} text-start`}
                  >
                    <span className="font-medium min-w-0 break-words leading-snug">{rubricName(node.names, locale)}</span>
                    <span className="text-[11px] text-muted">
                      {openSection
                        ? node.children.filter((c) => !c.archived).length
                          ? t("rubricKindsCount", { count: node.children.filter((c) => !c.archived).length })
                          : t("rubricLeaf")
                        : t("rubricDirectionsCount", { count: node.children.filter((c) => !c.archived).length })}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {fallback ? (
            <div className="space-y-2 border-t border-hairline pt-3">
              <span className="block text-[12px] text-muted">{t("rubricFallback")}</span>
              {fallback}
            </div>
          ) : null}
        </>
      )}
      {propose ? (
        <RubricPropose
          tree={tree}
          locale={locale}
          companyId={propose.companyId}
          productId={propose.productId}
          sectionId={sectionId}
          direction={chosen && chosen.level === "DIRECTION" ? chosen : null}
          initialName={searching && !hits.length ? query.trim() : undefined}
        />
      ) : null}
    </section>
  );
}
