/**
 * Привязка паспорта к рубрике (слайс DX). Здесь единственное место, где рубрика
 * спрашивается у базы: чистые правила лежат в `tree.ts`, а запрос нужен затем, что
 * справочник живёт в базе — существование направления и принадлежность стилей ему
 * проверяются так же, как занятость штрихкода в `createProduct`.
 */
import { prisma } from "@/lib/prisma";
import type { AttrField } from "@/lib/products/attr-field";
import { MAX_PRODUCT_STYLES, isRubricFormat, maxStylesFor, parseCustomFields, rubricBranchOfKind, rubricFields } from "@/lib/rubrics/tree";

export type RubricAttachReason =
  | "rubric_not_found"
  | "rubric_not_direction"
  | "rubric_archived"
  | "style_not_in_rubric"
  | "too_many_styles"
  | "rubric_wrong_branch";

export type RubricAttach = {
  rubricId: string | null;
  rubricStyleIds: string[];
  /** Категория каталога направления: выбор рубрики её подставляет (ось не раздваивается). */
  categoryKey: string | null;
  fields: AttrField[];
};

const EMPTY: RubricAttach = { rubricId: null, rubricStyleIds: [], categoryKey: null, fields: [] };

/**
 * `previousRubricId` — рубрика, которая у паспорта уже стоит: архивное направление
 * выбрать нельзя, но правка паспорта, который на нём висит, запрещаться не должна —
 * иначе архив справочника запирал бы чужие карточки.
 */
export async function resolveRubricAttach(
  rawRubricId: unknown,
  rawStyleIds: unknown,
  previousRubricId: string | null = null,
  /**
   * Тип позиции (слайс JR): товар описывается товарной веткой, занятие — веткой услуг.
   * Уже стоящую рубрику правило не трогает — вид модели DY с курсом (`DIGITAL`) наследует
   * направление занятия, и запирать его правку значило бы запереть чужую карточку.
   */
  kind: string | null = null,
): Promise<{ ok: true; data: RubricAttach } | { ok: false; reason: RubricAttachReason }> {
  const rubricId = typeof rawRubricId === "string" && rawRubricId.trim() ? rawRubricId.trim() : null;
  if (!rubricId) return { ok: true, data: EMPTY };

  const styleIds = Array.from(
    new Set((Array.isArray(rawStyleIds) ? rawStyleIds : []).filter((v): v is string => typeof v === "string" && Boolean(v.trim())).map((v) => v.trim())),
  );
  if (styleIds.length > MAX_PRODUCT_STYLES) return { ok: false, reason: "too_many_styles" };

  const row = await prisma.rubric.findUnique({
    where: { id: rubricId },
    select: {
      id: true,
      level: true,
      branch: true,
      archivedAt: true,
      categoryKey: true,
      fieldKeys: true,
      customFields: true,
      children: { select: { id: true, archivedAt: true } },
    },
  });
  if (!row) return { ok: false, reason: "rubric_not_found" };
  if (row.level !== "DIRECTION") return { ok: false, reason: "rubric_not_direction" };
  if (row.archivedAt && rubricId !== previousRubricId) return { ok: false, reason: "rubric_archived" };
  const wanted = kind ? rubricBranchOfKind(kind) : null;
  if (kind && rubricId !== previousRubricId && wanted !== row.branch) return { ok: false, reason: "rubric_wrong_branch" };
  if (styleIds.length > maxStylesFor(row.branch)) return { ok: false, reason: "too_many_styles" };

  const own = new Map(row.children.map((c) => [c.id, c]));
  for (const id of styleIds) {
    const style = own.get(id);
    // Чужой стиль дал бы путь «Йога › Сальса»; архивный стиль выбрать нельзя, но уже
    // отмеченный у паспорта остаётся — его снимает продавец, а не справочник.
    if (!style) return { ok: false, reason: "style_not_in_rubric" };
  }

  return {
    ok: true,
    data: {
      rubricId: row.id,
      rubricStyleIds: styleIds,
      categoryKey: row.categoryKey,
      fields: rubricFields({ fieldKeys: row.fieldKeys, customFields: parseCustomFields(row.customFields) ?? [] }),
    },
  };
}

/** Шаблон направления по id — для страницы паспорта и для проверки значений. */
export async function readRubricFields(rubricId: string | null): Promise<AttrField[]> {
  if (!rubricId) return [];
  const row = await prisma.rubric.findUnique({
    where: { id: rubricId },
    select: { fieldKeys: true, customFields: true },
  });
  if (!row) return [];
  return rubricFields({ fieldKeys: row.fieldKeys, customFields: parseCustomFields(row.customFields) ?? [] });
}

/**
 * Виды, разрешённые направлением (слайс DY). Рубрики нет — видов нет: ось видов
 * появляется только у занятия с направлением из справочника, потому что «плавание
 * онлайн» запрещает именно справочник (DX).
 */
export async function readRubricFormats(rubricId: string | null): Promise<string[]> {
  if (!rubricId) return [];
  const row = await prisma.rubric.findUnique({ where: { id: rubricId }, select: { formats: true } });
  return (row?.formats ?? []).filter(isRubricFormat);
}
