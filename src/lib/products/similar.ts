/**
 * Похожие паспорта по имени (ТЗ WPP 9.1: «перед публикацией выполняется проверка дублей»),
 * слайс DH.
 *
 * Зачем своя мера, а не поиск базы: проверка по штрихкоду у услуги и занятия не работает
 * вовсе — кода у них не бывает (правило DG), — а `LIKE` по имени считает «Чай зелёный» и
 * «Зелёный чай» разными строками. Поэтому имя нормализуется, бьётся на слова, и считается
 * доля общих слов (мера Жаккара). Функция чистая: правило видно тесту, а выборка базы —
 * только её ускорение.
 *
 * Найденное **советует**, а не запрещает: «Чай» и «Чай» — законно два разных паспорта, и
 * запрет по имени отвергал бы верное. ТЗ говорит ровно «предлагает подключиться».
 */

/** Своего совпадения ниже этой доли не показываем: шум читается как ложная тревога. */
export const SIMILAR_THRESHOLD = 0.5;
export const SIMILAR_LIMIT = 5;

/**
 * Регистр, диакритика и знаки к одному виду: «Käse-Platte» и «kase platte» — одно имя.
 * Цифры остаются: у «iPhone 15» и «iPhone 16» разница именно в них.
 *
 * Снятие диакритики задевает и кириллицу — «чай» становится «чаи», «зелёный» —
 * «зеленыи» (в NFD это «и» и «е» с надстрочным знаком). Это не побочный эффект, а то же
 * самое правило: «зеленый» и «зелёный» должны считаться одним именем, иначе дубль
 * разъезжается на одной букве. Сравнение внутреннее — на экран эта строка не идёт.
 */
export function normalizeName(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Слова имени. Односимвольные отбрасываем — это остатки знаков, а не слова. */
export function nameTokens(raw: string): string[] {
  return [...new Set(normalizeName(raw).split(" ").filter((w) => w.length > 1))];
}

/**
 * Доля общих слов. Точное совпадение нормализованного имени — всегда `1`, даже когда
 * слово одно: «Чай» против «Чай» это и есть подозрение на дубль.
 */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(nameTokens(a));
  const tb = new Set(nameTokens(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const token of ta) if (tb.has(token)) shared += 1;
  const union = ta.size + tb.size - shared;
  return union === 0 ? 0 : shared / union;
}

export type SimilarCandidate = {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  kind: string;
};

export type SimilarMatch = SimilarCandidate & { score: number; sameBrand: boolean };

/**
 * Отбор и порядок. Совпавший бренд поднимает счёт: «Nike Air» того же бренда вероятнее
 * дубль, чем чужого. Тип позиции не отсекает — продавец мог ошибиться типом, а дубль от
 * этого дублем быть не перестаёт.
 */
export function pickSimilar(
  candidates: readonly SimilarCandidate[],
  target: { name: string; brand?: string | null; excludeId?: string | null },
  limit = SIMILAR_LIMIT,
): SimilarMatch[] {
  const brand = normalizeName(target.brand ?? "");
  const out: SimilarMatch[] = [];
  for (const c of candidates) {
    if (target.excludeId && c.id === target.excludeId) continue;
    const base = nameSimilarity(target.name, c.name);
    if (base <= 0) continue;
    const sameBrand = Boolean(brand) && normalizeName(c.brand ?? "") === brand;
    const score = Math.min(1, sameBrand ? base + 0.2 : base);
    if (score < SIMILAR_THRESHOLD) continue;
    out.push({ ...c, score, sameBrand });
  }
  // Устойчивый порядок: при равном счёте — по имени, иначе список прыгал бы между показами.
  out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return out.slice(0, limit);
}
