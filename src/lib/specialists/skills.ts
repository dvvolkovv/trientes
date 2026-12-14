/**
 * Профессии специалиста — реестр в коде (слайс DB).
 *
 * Не свободное слово: «сантехник» двадцатью написаниями — это каталог, который
 * никто не найдёт, а по ключу позже будет считаться поиск по профессии и подбор
 * исполнителя. То же решение, что у видов заведения (BN), способов оплаты (BY)
 * и листа проверок (AP): набор закрытый, и ключ вне набора не проходит разбор.
 *
 * Подпись каждой профессии — строка перевода `specialist.skill.<ключ>`; граница
 * закреплена тестом, поэтому новая профессия без слов на двенадцати языках не
 * выйдет на сайт по-английски.
 */

export const SPECIALIST_SKILLS = [
  "plumber",
  "electrician",
  "handyman",
  "tiler",
  "painter",
  "carpenter",
  "furniture",
  "locksmith",
  "appliance",
  "cleaning",
  "moving",
  "gardening",
  "it",
  "tutor",
  // Примеры самого ТЗ: «учитель гитары», «преподаватель английского». Реестр и
  // есть тот «общий справочник услуг» для человека — дерево рубрик (DX) сюда не
  // тянем: его ветки несут поля шаблона паспорта и ось каталога позиций.
  "music",
  "language",
  "beauty",
  "other",
] as const;

export type SpecialistSkill = (typeof SPECIALIST_SKILLS)[number];

/** Сколько профессий разом. Больше пяти — это уже «починю всё», то есть ничего. */
export const MAX_SKILLS = 5;

export function isSpecialistSkill(raw: unknown): raw is SpecialistSkill {
  return typeof raw === "string" && (SPECIALIST_SKILLS as readonly string[]).includes(raw);
}

/**
 * Приводит набор к реестру: выдуманные ключи выбрасываются, повторы схлопываются,
 * порядок — порядок реестра (иначе одна и та же пара профессий писалась бы
 * двумя разными строками и сравнение наборов врало бы).
 */
export function normalizeSkills(raw: unknown): SpecialistSkill[] {
  const given = Array.isArray(raw) ? raw : [];
  const chosen = new Set(given.filter(isSpecialistSkill));
  return SPECIALIST_SKILLS.filter((k) => chosen.has(k)).slice(0, MAX_SKILLS);
}

export function skillLabelKey(skill: SpecialistSkill): string {
  return `specialist.skill.${skill}`;
}

/**
 * Отбор по профессии из адреса (слайс DC; с GF им отбираются направления).
 * Выдуманный ключ — это «без отбора», а не пустой список: ссылку правят руками,
 * и пустая страница читалась бы как «таких мастеров нет» (правило DC).
 */
export function parseSkillFilter(raw: unknown): SpecialistSkill | null {
  return isSpecialistSkill(raw) ? raw : null;
}
