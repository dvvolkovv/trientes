/**
 * Индикатор полноты по блокам паспорта (ТЗ WPP 6.1, последняя строка «Инструменты
 * рабочего пространства»), слайс FF.
 *
 * Это **не второй счёт полноты**. Уровень паспорта считает `passportLevel` (DG) одним
 * местом на три двери, и второй набор правил разошёлся бы с первым в первую же правку
 * (болезнь AU, урок BX о двух сборках одной витрины). Здесь уже посчитанное недостающее
 * только **раскладывается по блокам**, чтобы человек видел, в какой блок идти.
 *
 * Процентов не считаем: «паспорт заполнен на 64 %» — наше вычисление, которое ничего не
 * велит делать, а уровень обязан отвечать «что дальше» (дословно разбор DG).
 */
import { PRODUCT_BLOCKS, type ProductBlock } from "@/lib/products/blocks";
import type { LevelMissing, LevelResult } from "@/lib/products/level";

/**
 * Уровень блока — из таблицы ТЗ 5, а не из того, на какой ступени всплыло недостающее:
 * «Описание» это L2, «Происхождение» — L3, и это свойство блока, а не следствие порядка
 * проверок.
 */
export const BLOCK_LEVEL: Record<ProductBlock, 1 | 2 | 3> = {
  general: 1,
  media: 1,
  description: 2,
  attributes: 2,
  origin: 3,
  documents: 3,
};

/** Префикс поля шаблона: у него своя подпись на всех языках (решение DG). */
const ATTR_PREFIX = "attr:";

/**
 * Какому блоку принадлежит недостающее. Реестр закрытый: код без блока — дыра в правиле,
 * и её ловит тест (приём `fieldsWithoutBlock` в ED). `attestation` блоком правки не
 * владеет вовсе — подтверждения подписывает эксперт (FD), и для него своя строка.
 */
const MISSING_BLOCK: Record<string, ProductBlock> = {
  name: "general",
  category: "general",
  photo: "media",
  description: "description",
  usageRules: "description",
  origin: "origin",
  document: "documents",
};

export function blockOfMissing(code: LevelMissing): ProductBlock | null {
  if (code.startsWith(ATTR_PREFIX)) return "attributes";
  return MISSING_BLOCK[code] ?? null;
}

export type BlockCompleteness = {
  block: ProductBlock;
  level: 1 | 2 | 3;
  /** Недостающее этого блока теми же кодами, что отдаёт `passportLevel`. */
  missing: LevelMissing[];
  done: boolean;
};

export type Completeness = {
  blocks: BlockCompleteness[];
  /** Подтверждения (L4): отдельная строка, а не блок правки. */
  attestation: { done: boolean };
  /**
   * Недостающее, которому не нашлось блока. Пустой список — норма; непустой означает, что
   * `passportLevel` научился новому коду, а реестр о нём не знает. Молча прятать такое
   * нельзя (правило BK), поэтому отдаём наружу и показываем как есть.
   */
  unassigned: LevelMissing[];
};

export function blockCompleteness(level: LevelResult): Completeness {
  const all: LevelMissing[] = [...level.byLevel[1], ...level.byLevel[2], ...level.byLevel[3]];
  const byBlock = new Map<ProductBlock, LevelMissing[]>();
  const unassigned: LevelMissing[] = [];
  for (const code of all) {
    const block = blockOfMissing(code);
    if (!block) {
      if (!unassigned.includes(code)) unassigned.push(code);
      continue;
    }
    const list = byBlock.get(block) ?? [];
    if (!list.includes(code)) list.push(code);
    byBlock.set(block, list);
  }
  return {
    blocks: PRODUCT_BLOCKS.map((block) => {
      const missing = byBlock.get(block) ?? [];
      return { block, level: BLOCK_LEVEL[block], missing, done: missing.length === 0 };
    }),
    attestation: { done: level.byLevel[4].length === 0 },
    unassigned,
  };
}

/**
 * Все коды, которые умеет вернуть `passportLevel`, кроме полей шаблона (`attr:*` — у них
 * свой префикс) и `attestation` (у него своя строка). Нужен тесту: реестр обязан знать
 * каждый из них.
 */
export const LEVEL_MISSING_CODES = [
  "name",
  "category",
  "photo",
  "description",
  "usageRules",
  "origin",
  "document",
] as const;
