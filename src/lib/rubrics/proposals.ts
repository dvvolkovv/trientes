/**
 * Предложение новой ветки дерева (слайс JS) — чистые правила.
 *
 * Продавец, не нашедший своей ветки, не ждёт решения: позиция уже стоит в ближайшей ветке
 * или в общей группе каталога и продаётся. Предложение уходит владельцу справочника; когда
 * его одобрят, позиции переложат в новую ветку сами.
 *
 * Похожие предложения сливаются по ключу «родитель + имя без регистра и диакритики»:
 * модератор видит одну строку и число магазинов, а не пять одинаковых.
 */
import { hasLink } from "@/lib/promos/rules";
import { RUBRIC_LEVELS, type RubricLevel, type RubricNode } from "@/lib/rubrics/tree";

export const PROPOSAL_NAME_MIN = 2;
export const PROPOSAL_NAME_MAX = 60;
export const PROPOSAL_NOTE_MAX = 500;
/** Живых предложений у одного предприятия — сторож от заваливания, а не норма. */
export const PROPOSALS_OPEN_PER_COMPANY = 10;

export type ProposalReason =
  | "name_short"
  | "name_long"
  | "note_long"
  | "has_link"
  | "parent_invalid"
  | "already_exists"
  | "too_many";

export function proposalNameKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Что заводится под родителем: под разделом — направление, под направлением — вид. */
export function childLevelOf(parentLevel: RubricLevel): RubricLevel | null {
  const i = RUBRIC_LEVELS.indexOf(parentLevel);
  return i >= 0 && i < RUBRIC_LEVELS.length - 1 ? RUBRIC_LEVELS[i + 1] : null;
}

/** Ребёнок с тем же именем уже есть — на любом языке и в архиве тоже. */
export function existingChildNamed(parent: Pick<RubricNode, "children">, key: string): RubricNode | null {
  if (!key) return null;
  return (
    parent.children.find((c) => Object.values(c.names).some((n) => typeof n === "string" && proposalNameKey(n) === key)) ??
    null
  );
}

export function validateProposal(input: {
  name: unknown;
  note: unknown;
  parent: Pick<RubricNode, "level" | "children" | "archived"> | null;
}): { ok: true; name: string; note: string | null; key: string; level: RubricLevel } | { ok: false; reason: ProposalReason } {
  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
  if (name.length < PROPOSAL_NAME_MIN) return { ok: false, reason: "name_short" };
  if (name.length > PROPOSAL_NAME_MAX) return { ok: false, reason: "name_long" };
  const noteRaw = typeof input.note === "string" ? input.note.trim() : "";
  if (noteRaw.length > PROPOSAL_NOTE_MAX) return { ok: false, reason: "note_long" };
  // Название и пояснение читает человек платформы, а одобренное имя уходит в дерево
  // всем продавцам: ссылка там — дверь, за которую отвечали бы мы (правило BG).
  if (hasLink(name) || hasLink(noteRaw)) return { ok: false, reason: "has_link" };

  const parent = input.parent;
  const level = parent && !parent.archived ? childLevelOf(parent.level) : null;
  if (!parent || !level) return { ok: false, reason: "parent_invalid" };
  const key = proposalNameKey(name);
  if (existingChildNamed(parent, key)) return { ok: false, reason: "already_exists" };
  return { ok: true, name, note: noteRaw || null, key, level };
}

/**
 * Ключ для адреса из имени: модератор вправе поправить, но пустое поле означало бы, что
 * одобрение — это ещё и набор транслитерации руками.
 */
export function suggestSlug(name: string, parentSlug: string): string {
  const base = proposalNameKey(name)
    .replace(/[^a-z0-9 ]/g, "")
    .trim()
    .replace(/\s+/g, "-");
  const s = `${parentSlug}-${base || "new"}`.replace(/-+/g, "-").slice(0, 40).replace(/-$/, "");
  return /^[a-z0-9]/.test(s) ? s : `r-${s}`.slice(0, 40);
}
