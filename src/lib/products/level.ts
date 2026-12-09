/**
 * Уровни полноты паспорта L1–L4 (ТЗ WPP, раздел 5), слайс DG.
 *
 * Смысл уровней — не оценка продавца, а **ответ на вопрос «что дальше»**: карточку можно
 * опубликовать с минимумом полей, и человек должен видеть ровно то, чего не хватает для
 * следующей ступени, а не абстрактные проценты. Поэтому функция чистая и возвращает
 * список недостающего, а не одно число (тот же приём, что лестница товара в BM и
 * готовность к токенизации в BB).
 *
 * L4 даёт **живое подтверждение эксперта** (слайс FD): предприятие с признаком платформы
 * подписало блок паспорта по просьбе стюарда. Любое живое подтверждение считается — своей
 * иерархии блоков («подпись на медиа не считается») мы не вводим: эксперт сам отвечает за
 * то, что подписывает, а карточка называет проверенный блок. Выдать за L4 одобренную
 * заявку производителя нельзя: это другое утверждение.
 */
import { missingTemplateFields, type AttrValue } from "@/lib/products/templates";

/**
 * `0` — минимума нет: имени, категории или кадра. Паспорт при этом всё равно публичен
 * (черновиков у него нет, решение BB), поэтому ноль — это не «не опубликован», а «ещё
 * не дотянут до базового уровня». Без нуля экран говорил «базовый · чтобы получить L1,
 * нужно название» — обе половины строки противоречили друг другу (поймано живым
 * прогоном).
 */
export type PassportLevel = 0 | 1 | 2 | 3 | 4;

/** Описание короче — это заголовок, а не описание. Порог тот же, что у готовности BB. */
export const LEVEL_DESCRIPTION_CHARS = 120;

export type LevelInput = {
  kind: string;
  category: string;
  name: string;
  description: string;
  photoCount: number;
  documentCount: number;
  /** Правила использования: противопоказания, условия хранения, уход. */
  usage: string | null;
  /** Происхождение: хозяин-производитель забрал паспорт или назван словами. */
  hasOrigin: boolean;
  attributes: readonly AttrValue[];
  /**
   * Живые подтверждения экспертов (слайс FD). Считает `liveCount` по состоянию строки:
   * отозванное, истёкшее и устаревшее после правки блока в L4 не идут.
   */
  attestations: number;
};

/**
 * Недостающее — коды. `attr:<ключ>` означает поле шаблона: у него уже есть подпись на
 * всех языках, и второй словарь под те же слова разошёлся бы с первым.
 */
export type LevelMissing = string;

export type LevelResult = {
  level: PassportLevel;
  /** Следующая ступень, которой ещё нет. `null` — выше некуда. */
  next: 1 | 2 | 3 | 4 | null;
  missingForNext: LevelMissing[];
  /** Чего не хватает на каждой ступени — для списка в кабинете. */
  byLevel: Record<1 | 2 | 3 | 4, LevelMissing[]>;
};

function missingL1(i: LevelInput): LevelMissing[] {
  const out: LevelMissing[] = [];
  if (!i.name.trim()) out.push("name");
  if (!i.category.trim()) out.push("category");
  // Обложка — часть L1 по ТЗ: карточка без единого кадра покупателю ничего не говорит.
  if (i.photoCount < 1) out.push("photo");
  return out;
}

function missingL2(i: LevelInput): LevelMissing[] {
  const out: LevelMissing[] = [];
  if (i.description.trim().length < LEVEL_DESCRIPTION_CHARS) out.push("description");
  for (const key of missingTemplateFields(i.kind, i.category, i.attributes, 2)) out.push(`attr:${key}`);
  return out;
}

function missingL3(i: LevelInput): LevelMissing[] {
  const out: LevelMissing[] = [];
  if (!i.hasOrigin) out.push("origin");
  if (i.documentCount < 1) out.push("document");
  if (!i.usage || !i.usage.trim()) out.push("usageRules");
  for (const key of missingTemplateFields(i.kind, i.category, i.attributes, 3)) {
    // Поля второго уровня уже названы на своей ступени — повтор читался бы как два
    // разных требования.
    if (!out.includes(`attr:${key}`)) out.push(`attr:${key}`);
  }
  return out;
}

export function passportLevel(input: LevelInput): LevelResult {
  const l1 = missingL1(input);
  const l2 = missingL2(input);
  const l3raw = missingL3(input);
  const l2set = new Set(l2);
  const l3 = l3raw.filter((m) => !l2set.has(m));
  const l4 = input.attestations > 0 ? [] : ["attestation"];

  const byLevel: Record<1 | 2 | 3 | 4, LevelMissing[]> = { 1: l1, 2: l2, 3: l3, 4: l4 };

  // Ступень считается взятой только когда взяты все предыдущие: паспорт с документом,
  // но без описания — это L1 с документом, а не L3.
  let level: PassportLevel = 0;
  if (l1.length === 0) level = 1;
  if (l1.length === 0 && l2.length === 0) level = 2;
  if (l1.length === 0 && l2.length === 0 && l3.length === 0) level = 3;
  if (l1.length === 0 && l2.length === 0 && l3.length === 0 && l4.length === 0) level = 4;

  const next: 1 | 2 | 3 | 4 | null = level === 4 ? null : ((level + 1) as 1 | 2 | 3 | 4);
  const missingForNext = next === null ? [] : byLevel[next];

  return { level, next, missingForNext, byLevel };
}
