/**
 * Библиотека полей рубрик (ТЗ конструктора занятий: «к каждому направлению справочник
 * привязывает шаблон полей»), слайс DX.
 *
 * Библиотека — в коде, а само дерево рубрик — в базе, и это главное деление слайса: ключ
 * в коде приходит с прозой, единицей и закрытым списком на двенадцати языках, а поле,
 * заведённое строкой в базе, вышло бы на экран пустым (болезнь уборки AU и слайса DJ).
 * Поэтому администратор справочника **выбирает** поля отсюда, а чего тут нет — заводит
 * своим полем с названием словами.
 *
 * Ключи нарочно те же, что в шаблонах по типу позиции (`style`, `level`, `duration`,
 * `capacity`, `bringWith`, `contraindications`): одна подпись на один вопрос — то же
 * правило, которым лист проверок AP держит общие ключи между типами заявок.
 */
import type { AttrField } from "@/lib/products/attr-field";

export const RUBRIC_FIELD_LIBRARY: readonly AttrField[] = [
  // Занятие: то, что ТЗ называет общим для спорта, культуры и обучения.
  { key: "style", type: "text", level: 2 },
  { key: "level", type: "select", options: ["beginner", "intermediate", "advanced"], level: 2 },
  { key: "duration", type: "number", unit: "min", level: 2 },
  { key: "capacity", type: "number", unit: "place", level: 2 },
  { key: "classLanguage", type: "text", level: 2 },
  { key: "forWhom", type: "text", level: 2 },
  { key: "bringWith", type: "text", level: 3 },
  { key: "contraindications", type: "text", level: 3 },
  // Примеры ТЗ по направлениям: плавание, языки, танцы, детские секции.
  { key: "poolName", type: "text", level: 2 },
  { key: "poolDepth", type: "number", unit: "m", level: 3 },
  { key: "swimCapRequired", type: "select", options: ["yes", "no"], level: 3 },
  { key: "cefrLevel", type: "select", options: ["a1", "a2", "b1", "b2", "c1", "c2"], level: 2 },
  { key: "teachingLanguage", type: "text", level: 2 },
  { key: "partnerNeeded", type: "select", options: ["yes", "no"], level: 3 },
  { key: "footwear", type: "text", level: 3 },
  { key: "ageFrom", type: "number", unit: "year", level: 2 },
  { key: "ageTo", type: "number", unit: "year", level: 3 },
  { key: "lessonsCount", type: "number", unit: "lesson", level: 2 },
] as const;

const BY_KEY = new Map(RUBRIC_FIELD_LIBRARY.map((f) => [f.key, f]));

export const RUBRIC_FIELD_KEYS: readonly string[] = RUBRIC_FIELD_LIBRARY.map((f) => f.key);

export function isLibraryField(key: unknown): key is string {
  return typeof key === "string" && BY_KEY.has(key);
}

export function libraryField(key: string): AttrField | undefined {
  return BY_KEY.get(key);
}
