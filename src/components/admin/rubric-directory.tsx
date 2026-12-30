"use client";

import { formatTcc } from "@/lib/classification/tcc";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { RUBRIC_FIELD_LIBRARY } from "@/lib/rubrics/field-library";
import {
  RUBRIC_BRANCHES,
  RUBRIC_FORMATS,
  rubricName,
  type RubricBranch,
  type CustomRubricField,
  type RubricNode,
} from "@/lib/rubrics/tree";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { archiveRubric, createRubric, moveRubric, restoreRubric, suggestRubricCodes, updateRubric } from "@/app/actions/rubrics";
import { GPC_BROWSER, UNSPSC_BROWSER, type CodeSuggestion } from "@/lib/classification/suggest";

/**
 * Справочник рубрик глазами владельца (слайс DX). Экран один, потому что дерево читается
 * целиком: раздел → направление → стиль, и прятать уровни за переходами значило бы
 * заставлять искать направление, у которого забыли поля.
 *
 * Поля шаблона выбираются **из библиотеки в коде** (у каждого есть слова на двенадцати
 * языках), а чего там нет — заводится своим полем с названием словами; оно показывается
 * как есть, без перевода, и это сказано строкой на экране.
 */

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

type Draft = {
  slug: string;
  nameEn: string;
  nameLocal: string;
  naceCode: string;
  gpcCode: string;
  unspscCode: string;
  categoryKey: string;
  fieldKeys: string[];
  customFields: CustomRubricField[];
  formats: string[];
  branch: RubricBranch;
};

function draftFrom(node: RubricNode | null, locale: string, branch: RubricBranch = "SERVICES"): Draft {
  return {
    slug: node?.slug ?? "",
    nameEn: node?.names.en ?? "",
    nameLocal: node ? ((node.names as Record<string, string | undefined>)[locale] ?? "") : "",
    naceCode: node?.naceCode ?? "",
    gpcCode: node?.gpcCode ?? "",
    unspscCode: node?.unspscCode ?? "",
    categoryKey: node ? (node.categoryKey ?? "") : branch === "GOODS" ? "" : "services",
    fieldKeys: node ? [...node.fieldKeys] : [],
    customFields: node ? node.customFields.map((c) => ({ ...c })) : [],
    formats: node ? [...node.formats] : branch === "GOODS" ? [] : ["onsite"],
    branch: node?.branch ?? branch,
  };
}

export function RubricDirectory({
  tree,
  usage,
  locale,
}: {
  tree: RubricNode[];
  usage: Record<string, number>;
  locale: string;
}) {
  const t = useTranslations("admin.rubrics");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; reason?: string }>) => {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(res.reason ?? "failed");
      else {
        setOpen(null);
        setAdding(null);
      }
    });
  };

  return (
    <div className="space-y-6">
      <p className="text-[13px] text-muted">{t("about")}</p>
      {error ? <p className="text-[13px] font-semibold text-down">{t(`error.${error}`)}</p> : null}

      {tree.length === 0 ? <p className="text-sm text-muted">{t("empty")}</p> : null}

      {tree.map((section) => (
        <section key={section.id} className="rounded-[22px] border border-hairline bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-[20px] font-bold tracking-[-0.02em]">{rubricName(section.names, locale)}</h2>
            <span className="num text-[11px] uppercase tracking-[0.18em] text-muted">{section.slug}</span>
            <span className="text-[12px] text-muted">{t(`branchName.${section.branch}`)}</span>
            {section.naceCode ? <span className="text-[12px] text-muted">NACE {section.naceCode}</span> : null}
            {section.tccCode ? <span className="num text-[12px] text-muted">{formatTcc(section.tccCode)}</span> : null}
            {section.gpcCode ? <span className="num text-[12px] text-muted">GPC {section.gpcCode}</span> : null}
            {section.unspscCode ? <span className="num text-[12px] text-muted">UNSPSC {section.unspscCode}</span> : null}
            {section.archived ? <span className="text-[12px] font-semibold text-down">{t("archived")}</span> : null}
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen(open === section.id ? null : section.id)}>
              {t("edit")}
            </button>
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setAdding(adding === `dir:${section.id}` ? null : `dir:${section.id}`)}>
              {t("addDirection")}
            </button>
          </div>

          {open === section.id ? (
            <RubricForm
              kind="SECTION"
              draft={draftFrom(section, locale)}
              locale={locale}
              pending={pending}
              onCancel={() => setOpen(null)}
              onSave={(d) => run(() => updateRubric(section.id, toInput(d, "SECTION", locale)))}
              extra={
                <div className="grid gap-2 sm:grid-cols-3">
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => moveRubric(section.id, "up"))}>
                    {t("moveUp")}
                  </button>
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => moveRubric(section.id, "down"))}>
                    {t("moveDown")}
                  </button>
                  {section.archived ? (
                    <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => restoreRubric(section.id))}>
                      {t("restore")}
                    </button>
                  ) : (
                    <button type="button" className={ADMIN_BUTTON_DANGER} onClick={() => run(() => archiveRubric(section.id))}>
                      {t("archive")}
                    </button>
                  )}
                </div>
              }
            />
          ) : null}

          {adding === `dir:${section.id}` ? (
            <RubricForm
              contextPath={rubricName(section.names, "en")}
              kind="DIRECTION"
              draft={{
                ...draftFrom(null, locale, section.branch),
                categoryKey: section.categoryKey ?? (section.branch === "GOODS" ? "other" : "services"),
              }}
              locale={locale}
              pending={pending}
              onCancel={() => setAdding(null)}
              onSave={(d) => run(() => createRubric({ ...toInput(d, "DIRECTION", locale), level: "DIRECTION", parentId: section.id }))}
            />
          ) : null}

          <div className="space-y-3">
            {section.children.map((direction) => {
              const count = usage[direction.id] ?? 0;
              return (
                <article key={direction.id} className="rounded-[18px] border border-hairline bg-card-alt p-3 space-y-2">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h3 className="font-semibold">{rubricName(direction.names, locale)}</h3>
                    <span className="num text-[11px] uppercase tracking-[0.18em] text-muted">{direction.slug}</span>
                    {direction.archived ? <span className="text-[12px] font-semibold text-down">{t("archived")}</span> : null}
                  </div>
                  <p className="text-[12px] text-muted">
                    {t("summary", {
                      styles: direction.children.length,
                      fields: direction.fieldKeys.length + direction.customFields.length,
                      formats: direction.formats.map((f) => t(`format.${f}`)).join(" · ") || "—",
                    })}
                    {direction.naceCode ? ` · NACE ${direction.naceCode}` : ""}
                    {direction.tccCode ? ` · ${formatTcc(direction.tccCode)}` : ""}
                    {direction.gpcCode ? ` · GPC ${direction.gpcCode}` : ""}
                    {direction.unspscCode ? ` · UNSPSC ${direction.unspscCode}` : ""}
                    {count ? ` · ${t("usage", { count })}` : ""}
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen(open === direction.id ? null : direction.id)}>
                      {t("edit")}
                    </button>
                    <button
                      type="button"
                      className={ADMIN_BUTTON_SECONDARY}
                      onClick={() => setAdding(adding === `style:${direction.id}` ? null : `style:${direction.id}`)}
                    >
                      {t("addStyle")}
                    </button>
                  </div>

                  {direction.children.length ? (
                    <ul className="flex flex-wrap gap-2">
                      {/* Чип стиля — одна кнопка: нажатие открывает его правку. Двух
                          целей внутри чипа не держим (правило AI о неоднозначной
                          подписи), и это же лечит перенос: на 280 px «имя +
                          Редактировать» не влезало (измерение, а не глаз). */}
                      {direction.children.map((style) => (
                        <li key={style.id} className="min-w-0">
                          <button
                            type="button"
                            aria-label={`${t("edit")}: ${rubricName(style.names, locale)}`}
                            onClick={() => setOpen(open === style.id ? null : style.id)}
                            className={`flex min-h-11 min-w-0 items-center rounded-full border border-hairline px-3 py-1 text-start text-[12px] break-words hover:border-accent ${
                              style.archived ? "text-muted line-through" : ""
                            }`}
                          >
                            {rubricName(style.names, locale)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[12px] text-muted">{t("stylesEmpty")}</p>
                  )}

                  {direction.children.map((style) =>
                    open === style.id ? (
                      <RubricForm
                        contextPath={`${rubricName(section.names, "en")} › ${rubricName(direction.names, "en")}`}
                        key={`form-${style.id}`}
                        kind="STYLE"
                        draft={draftFrom(style, locale)}
                        locale={locale}
                        pending={pending}
                        onCancel={() => setOpen(null)}
                        onSave={(d) => run(() => updateRubric(style.id, toInput(d, "STYLE", locale)))}
                        extra={
                          <div className="grid gap-2 sm:grid-cols-3">
                            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => moveRubric(style.id, "up"))}>
                              {t("moveUp")}
                            </button>
                            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => moveRubric(style.id, "down"))}>
                              {t("moveDown")}
                            </button>
                            {style.archived ? (
                              <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => restoreRubric(style.id))}>
                                {t("restore")}
                              </button>
                            ) : (
                              <button type="button" className={ADMIN_BUTTON_DANGER} onClick={() => run(() => archiveRubric(style.id))}>
                                {t("archive")}
                              </button>
                            )}
                          </div>
                        }
                      />
                    ) : null,
                  )}

                  {adding === `style:${direction.id}` ? (
                    <RubricForm
                      contextPath={`${rubricName(section.names, "en")} › ${rubricName(direction.names, "en")}`}
                      kind="STYLE"
                      draft={draftFrom(null, locale, section.branch)}
                      locale={locale}
                      pending={pending}
                      onCancel={() => setAdding(null)}
                      onSave={(d) => run(() => createRubric({ ...toInput(d, "STYLE", locale), level: "STYLE", parentId: direction.id }))}
                    />
                  ) : null}

                  {open === direction.id ? (
                    <RubricForm
                      contextPath={rubricName(section.names, "en")}
                      kind="DIRECTION"
                      draft={draftFrom(direction, locale)}
                      locale={locale}
                      pending={pending}
                      onCancel={() => setOpen(null)}
                      onSave={(d) => run(() => updateRubric(direction.id, toInput(d, "DIRECTION", locale)))}
                      extra={
                        <div className="grid gap-2 sm:grid-cols-3">
                          <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => moveRubric(direction.id, "up"))}>
                            {t("moveUp")}
                          </button>
                          <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => moveRubric(direction.id, "down"))}>
                            {t("moveDown")}
                          </button>
                          {direction.archived ? (
                            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => run(() => restoreRubric(direction.id))}>
                              {t("restore")}
                            </button>
                          ) : (
                            <button type="button" className={ADMIN_BUTTON_DANGER} onClick={() => run(() => archiveRubric(direction.id))}>
                              {t("archive")}
                            </button>
                          )}
                        </div>
                      }
                    />
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ))}

      <section className="rounded-[22px] border border-dashed border-hairline p-4 space-y-3">
        <h2 className="text-[18px] font-bold tracking-[-0.02em]">{t("addSection")}</h2>
        {adding === "section" ? (
          <RubricForm
            kind="SECTION"
            draft={draftFrom(null, locale, "GOODS")}
            chooseBranch
            locale={locale}
            pending={pending}
            onCancel={() => setAdding(null)}
            onSave={(d) => run(() => createRubric({ ...toInput(d, "SECTION", locale), level: "SECTION", parentId: null }))}
          />
        ) : (
          <button type="button" className={ADMIN_BUTTON} onClick={() => setAdding("section")}>
            {t("addSection")}
          </button>
        )}
      </section>
    </div>
  );
}

function toInput(d: Draft, level: "SECTION" | "DIRECTION" | "STYLE", locale: string) {
  const names: Record<string, string> = { en: d.nameEn.trim() };
  if (locale !== "en" && d.nameLocal.trim()) names[locale] = d.nameLocal.trim();
  const base = { slug: d.slug.trim(), level, names, naceCode: d.naceCode.trim(), gpcCode: d.gpcCode.trim(), unspscCode: d.unspscCode.trim(), branch: d.branch };
  if (level === "SECTION") return { ...base, categoryKey: d.categoryKey };
  if (level !== "DIRECTION") return base;
  return {
    ...base,
    categoryKey: d.categoryKey,
    fieldKeys: d.fieldKeys,
    customFields: d.customFields,
    formats: d.formats,
  };
}

function RubricForm({
  kind,
  draft,
  locale,
  pending,
  onSave,
  onCancel,
  extra,
  chooseBranch = false,
  contextPath = "",
}: {
  kind: "SECTION" | "DIRECTION" | "STYLE";
  /** Путь родителей по-английски — помощнику кодов (слайс JW) нужна ветка целиком. */
  contextPath?: string;
  /** Ветку выбирают только при заведении раздела: правкой она не меняется (JR). */
  chooseBranch?: boolean;
  draft: Draft;
  locale: string;
  pending: boolean;
  onSave: (d: Draft) => void;
  onCancel: () => void;
  extra?: React.ReactNode;
}) {
  const t = useTranslations("admin.rubrics");
  const tp = useTranslations("products");
  const [d, setD] = useState<Draft>(draft);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setD((prev) => ({ ...prev, [key]: value }));

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

  return (
    <div className="space-y-3 rounded-[18px] border border-hairline bg-card p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className={LABEL}>{t("slug")}</span>
          <input value={d.slug} onChange={(e) => set("slug", e.target.value)} className={INPUT} />
          <span className="block text-[11px] text-muted">{t("slugHint")}</span>
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("nameEn")}</span>
          <input value={d.nameEn} onChange={(e) => set("nameEn", e.target.value)} className={INPUT} />
          <span className="block text-[11px] text-muted">{t("nameEnHint")}</span>
        </label>
        {locale !== "en" ? (
          <label className="block space-y-1">
            <span className={LABEL}>{t("nameLocal", { locale })}</span>
            <input value={d.nameLocal} onChange={(e) => set("nameLocal", e.target.value)} className={INPUT} />
          </label>
        ) : null}
        <label className="block space-y-1">
          <span className={LABEL}>{t("nace")}</span>
          <input value={d.naceCode} onChange={(e) => set("naceCode", e.target.value)} className={INPUT} />
          <span className="block text-[11px] text-muted">{t("naceHint")}</span>
        </label>
        {d.branch === "GOODS" ? (
          <label className="block space-y-1">
            <span className={LABEL}>{t("gpc")}</span>
            <input value={d.gpcCode} onChange={(e) => set("gpcCode", e.target.value)} inputMode="numeric" className={INPUT} />
          </label>
        ) : null}
        <label className="block space-y-1">
          <span className={LABEL}>{t("unspsc")}</span>
          <input value={d.unspscCode} onChange={(e) => set("unspscCode", e.target.value)} inputMode="numeric" className={INPUT} />
          <span className="block text-[11px] text-muted">{t("classCodeHint")}</span>
        </label>
        <CodeSuggest
          path={[contextPath, d.nameEn.trim()].filter(Boolean).join(" › ")}
          branch={d.branch}
          onPick={(field, code) => set(field, code)}
        />
      </div>

      {kind === "SECTION" && chooseBranch ? (
        <div className="space-y-2">
          <span className={LABEL}>{t("branch")}</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {RUBRIC_BRANCHES.map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={d.branch === b}
                onClick={() => setD((prev) => ({ ...prev, branch: b, formats: b === "GOODS" ? [] : prev.formats, categoryKey: b === "GOODS" ? "" : prev.categoryKey }))}
                className={`${ADMIN_TILE_CHOICE} ${d.branch === b ? "border-accent" : ""}`}
              >
                <span className="font-medium">{t(`branchName.${b}`)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {kind === "SECTION" && d.branch === "GOODS" ? (
        <label className="block space-y-1">
          <span className={LABEL}>{t("sectionCategory")}</span>
          <select value={d.categoryKey} onChange={(e) => set("categoryKey", e.target.value)} className={INPUT}>
            <option value="">{t("sectionCategoryNone")}</option>
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {tp(`category.${c}`)}
              </option>
            ))}
          </select>
          <span className="block text-[11px] text-muted">{t("sectionCategoryHint")}</span>
        </label>
      ) : null}

      {kind === "DIRECTION" ? (
        <>
          <label className="block space-y-1">
            <span className={LABEL}>{t("category")}</span>
            <select value={d.categoryKey} onChange={(e) => set("categoryKey", e.target.value)} className={INPUT}>
              {PRODUCT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {tp(`category.${c}`)}
                </option>
              ))}
            </select>
            <span className="block text-[11px] text-muted">{t("categoryHint")}</span>
          </label>

          <div className="space-y-2">
            <span className={LABEL}>{t("fields")}</span>
            <span className="block text-[11px] text-muted">{t("fieldsHint")}</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {RUBRIC_FIELD_LIBRARY.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={d.fieldKeys.includes(f.key)}
                  onClick={() => set("fieldKeys", toggle(d.fieldKeys, f.key))}
                  className={`${ADMIN_TILE_CHOICE} ${d.fieldKeys.includes(f.key) ? "border-accent" : ""}`}
                >
                  <span className="font-medium min-w-0 break-words leading-snug">{tp(`attr.${f.key}`)}</span>
                  <span className="text-[11px] text-muted">{t(`type.${f.type}`)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className={LABEL}>{t("customFields")}</span>
            <span className="block text-[11px] text-muted">{t("customHint")}</span>
            {d.customFields.map((c, i) => (
              <div key={`${c.key}-${i}`} className="grid gap-2 sm:grid-cols-4">
                <input
                  value={c.label}
                  placeholder={t("customLabel")}
                  onChange={(e) =>
                    set(
                      "customFields",
                      d.customFields.map((x, j) => (i === j ? { ...x, label: e.target.value } : x)),
                    )
                  }
                  className={INPUT}
                />
                <select
                  value={c.type}
                  onChange={(e) =>
                    set(
                      "customFields",
                      d.customFields.map((x, j) => (i === j ? { ...x, type: e.target.value as CustomRubricField["type"] } : x)),
                    )
                  }
                  className={INPUT}
                >
                  <option value="text">{t("type.text")}</option>
                  <option value="number">{t("type.number")}</option>
                  <option value="select">{t("type.select")}</option>
                </select>
                <input
                  value={c.type === "select" ? (c.options ?? []).join(", ") : (c.unit ?? "")}
                  placeholder={c.type === "select" ? t("customOptions") : t("customUnit")}
                  onChange={(e) =>
                    set(
                      "customFields",
                      d.customFields.map((x, j) =>
                        i === j
                          ? c.type === "select"
                            ? { ...x, options: e.target.value.split(",").map((o) => o.trim()).filter(Boolean) }
                            : { ...x, unit: e.target.value }
                          : x,
                      ),
                    )
                  }
                  className={INPUT}
                />
                <button
                  type="button"
                  className={ADMIN_BUTTON_SECONDARY}
                  onClick={() => set("customFields", d.customFields.filter((_, j) => j !== i))}
                >
                  {t("customRemove")}
                </button>
              </div>
            ))}
            <button
              type="button"
              className={ADMIN_BUTTON_SECONDARY}
              onClick={() => set("customFields", [...d.customFields, { key: "", label: "", type: "text" }])}
            >
              {t("customAdd")}
            </button>
          </div>

          {d.branch === "GOODS" ? null : (
          <div className="space-y-2">
            <span className={LABEL}>{t("formats")}</span>
            <span className="block text-[11px] text-muted">{t("formatsHint")}</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {RUBRIC_FORMATS.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={d.formats.includes(f)}
                  onClick={() => set("formats", toggle(d.formats, f))}
                  className={`${ADMIN_TILE_CHOICE} ${d.formats.includes(f) ? "border-accent" : ""}`}
                >
                  <span className="font-medium">{t(`format.${f}`)}</span>
                </button>
              ))}
            </div>
          </div>
          )}
        </>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={() => onSave(d)}>
          {t("save")}
        </button>
        <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={onCancel}>
          {t("cancel")}
        </button>
      </div>
      {extra}
    </div>
  );
}

/**
 * Помощник сопоставления (слайс JW): модель предлагает коды, нажатие кандидата лишь
 * подставляет его в поле формы — записывает «Сохранить». Проверить код глазом
 * обязательно: своей сверки с реестрами у нас нет, и экран говорит это словами.
 */
function CodeSuggest({
  path,
  branch,
  onPick,
}: {
  path: string;
  branch: string;
  onPick: (field: "gpcCode" | "unspscCode", code: string) => void;
}) {
  const t = useTranslations("admin.rubrics.suggest");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CodeSuggestion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const goods = branch === "GOODS";
  const run = () =>
    start(async () => {
      setError(null);
      const r = await suggestRubricCodes(path, branch);
      if (r.ok) setResult({ gpc: r.gpc, unspsc: r.unspsc });
      else {
        setResult(null);
        setError(r.reason);
      }
    });
  const list = (field: "gpcCode" | "unspscCode", label: string, items: CodeSuggestion["gpc"]) => (
    <div className="space-y-1">
      <span className="block text-[11px] text-muted">{label}</span>
      {items.length ? (
        <div className="flex flex-wrap gap-2">
          {items.map((c) => (
            <button
              key={c.code}
              type="button"
              onClick={() => onPick(field, c.code)}
              className="flex min-h-11 min-w-0 items-center rounded-full border border-hairline px-3 py-1 text-start text-[12px] break-words hover:border-accent"
            >
              <span className="num">{c.code}</span>
              {c.title ? <span className="ms-2 text-muted">{c.title}</span> : null}
            </button>
          ))}
        </div>
      ) : (
        <span className="block text-[12px] text-muted">{t("none")}</span>
      )}
    </div>
  );
  return (
    <div className="space-y-2 sm:col-span-2">
      <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending || !path} onClick={run}>
        {pending ? t("running") : t("button")}
      </button>
      {!path ? <span className="block text-[11px] text-muted">{t("needName")}</span> : null}
      {error ? <span className="block text-[12px] text-danger">{t(`error.${error}`)}</span> : null}
      {result ? (
        <div className="space-y-2 rounded-[14px] border border-hairline p-3">
          {goods ? list("gpcCode", "GS1 GPC", result.gpc) : null}
          {list("unspscCode", "UNSPSC", result.unspsc)}
          <p className="text-[11px] text-muted">
            {t("verify")}{" "}
            {goods ? (
              <a href={GPC_BROWSER} target="_blank" rel="noopener noreferrer" className="underline">GS1 GPC</a>
            ) : null}
            {goods ? " · " : null}
            <a href={UNSPSC_BROWSER} target="_blank" rel="noopener noreferrer" className="underline">UNSPSC</a>
          </p>
        </div>
      ) : null}
    </div>
  );
}
