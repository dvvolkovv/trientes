/**
 * Видеокурс: уроки, доступ, устройства (слайс EC, ТЗ конструктора занятий — столбец
 * «Видеокурс» таблицы «Поля по видам»).
 * Спека `docs/superpowers/specs/2026-12-06-wpp-video-course-design.md`.
 *
 * Здесь только правила, без базы и без сети: их читают и экраны, и серверные действия, и
 * маршрут выдачи ссылки. Вторая копия правила в браузере разошлась бы с первой — живой
 * прогон BX уже показал цену двух сборок одной витрины.
 */

/** Курс — это цифровая позиция. Вид `course` даёт `DIGITAL` сам (слайс DY), но курс
 *  бывает и один, без оси видов: ось из одного значения DY не заводит вовсе («переключатель
 *  с одной кнопкой — обманка»), и привязывать уроки к оси значило бы запретить курс-одиночку.
 *  «Видеокурс» — тот цифровой паспорт, у которого уроки есть; нет уроков — нет и раздела. */
export function isCourseKind(kind: string): boolean {
  return kind === "DIGITAL";
}

export const MAX_LESSONS = 60;
export const MAX_LESSON_BYTES = 600 * 1024 * 1024;
export const DAILY_LESSON_UPLOADS = 40;
/** Срок подписанной ссылки. Шесть часов: урок длиной в час не должен обрываться на
 *  середине, а перемотка после истечения срока перестала бы работать (Range-запрос несёт
 *  ту же подпись). Короче — рвём просмотр, дольше — ушедшая ссылка живёт лишний день. */
export const LINK_TTL_SEC = 6 * 60 * 60;
export const MAX_DEVICE_LIMIT = 20;
export const MAX_ACCESS_DAYS = 3650;
export const MAX_LESSON_TITLE = 160;
export const MAX_LESSON_NOTE = 2000;
export const MAX_LESSON_MINUTES = 24 * 60;

export type LessonInput = {
  title: string;
  note: string;
  durationMin: string | number | null;
  freePreview: boolean;
};

export type LessonValues = {
  title: string;
  note: string | null;
  durationMin: number | null;
  freePreview: boolean;
};

export type LessonParse = { ok: true; values: LessonValues } | { ok: false; reason: LessonReason };

export const LESSON_REASONS = ["title_required", "title_long", "note_long", "duration_invalid"] as const;
export type LessonReason = (typeof LESSON_REASONS)[number];

export function parseLessonInput(input: LessonInput): LessonParse {
  const title = input.title.trim();
  if (!title) return { ok: false, reason: "title_required" };
  if (title.length > MAX_LESSON_TITLE) return { ok: false, reason: "title_long" };
  const note = input.note.trim();
  if (note.length > MAX_LESSON_NOTE) return { ok: false, reason: "note_long" };

  let durationMin: number | null = null;
  const raw = typeof input.durationMin === "number" ? String(input.durationMin) : (input.durationMin ?? "").trim();
  if (raw) {
    const n = Number(raw);
    // Минуты заявляет продавец: `ffprobe` на машине нет, и измерять нам нечем (правило BB).
    if (!Number.isInteger(n) || n <= 0 || n > MAX_LESSON_MINUTES) return { ok: false, reason: "duration_invalid" };
    durationMin = n;
  }
  return { ok: true, values: { title, note: note || null, durationMin, freePreview: Boolean(input.freePreview) } };
}

export const COURSE_TERMS_REASONS = ["access_days_invalid", "device_limit_invalid"] as const;
export type CourseTermsReason = (typeof COURSE_TERMS_REASONS)[number];

export type CourseTerms = { accessDays: number | null; deviceLimit: number | null };

/**
 * Условия доступа у предложения. Пустое поле — **отсутствие ограничения**, а не ноль:
 * «навсегда» в словах ТЗ и «без ограничения устройств» выражаются именно пустотой
 * (дословно правило `passVisits = null` в DJ).
 */
export function parseCourseTerms(accessDays: string, deviceLimit: string): { ok: true; terms: CourseTerms } | { ok: false; reason: CourseTermsReason } {
  const days = accessDays.trim();
  const limit = deviceLimit.trim();
  let accessDaysValue: number | null = null;
  if (days) {
    const n = Number(days);
    if (!Number.isInteger(n) || n <= 0 || n > MAX_ACCESS_DAYS) return { ok: false, reason: "access_days_invalid" };
    accessDaysValue = n;
  }
  let deviceLimitValue: number | null = null;
  if (limit) {
    const n = Number(limit);
    if (!Number.isInteger(n) || n <= 0 || n > MAX_DEVICE_LIMIT) return { ok: false, reason: "device_limit_invalid" };
    deviceLimitValue = n;
  }
  return { ok: true, terms: { accessDays: accessDaysValue, deviceLimit: deviceLimitValue } };
}

/** Срок доступа считается **с выдачи**, а не с продажи: у курса нет кода активации, и
 *  открывают его сразу (отличие от абонемента DJ, где отсчёт идёт с активации). */
export function accessExpiry(accessDays: number | null, now: Date): Date | null {
  if (accessDays === null) return null;
  return new Date(now.getTime() + accessDays * 24 * 60 * 60 * 1000);
}

export type AccessState = "live" | "expired" | "revoked";

export type AccessGate = {
  expiresAt: Date | null;
  revokedAt: Date | null;
};

export function accessState(access: AccessGate, now: Date = new Date()): AccessState {
  if (access.revokedAt) return "revoked";
  // Истёкший срок гасит доступ **сам**, проверкой в чтении, а не прогоном: прогон мог бы
  // не состояться, и доступ прожил бы лишний день (дословно правило AS о праве со сроком).
  if (access.expiresAt && access.expiresAt.getTime() <= now.getTime()) return "expired";
  return "live";
}

export type LessonGate = {
  freePreview: boolean;
  videoPath: string | null;
};

export const WATCH_REASONS = ["no_video", "need_access", "access_expired", "access_revoked", "device_limit"] as const;
export type WatchReason = (typeof WATCH_REASONS)[number];

export type WatchDecision = { ok: true } | { ok: false; reason: WatchReason };

/**
 * Можно ли смотреть этот урок.
 *
 * Бесплатный урок смотрят **все, включая не вошедших**: бесплатное значит бесплатное, а
 * вход ради превью отпугивает (решение слайса). Мера частоты nginx (DA) уже стоит.
 */
export function canWatch({
  lesson,
  access,
  deviceCount,
  deviceKnown,
  now = new Date(),
}: {
  lesson: LessonGate;
  access: (AccessGate & { deviceLimit: number | null }) | null;
  /** Сколько устройств уже заведено у этого доступа. */
  deviceCount?: number;
  /** Это устройство уже среди них: тогда лимит его не касается. */
  deviceKnown?: boolean;
  now?: Date;
}): WatchDecision {
  if (!lesson.videoPath) return { ok: false, reason: "no_video" };
  if (lesson.freePreview) return { ok: true };
  if (!access) return { ok: false, reason: "need_access" };
  const state = accessState(access, now);
  if (state === "revoked") return { ok: false, reason: "access_revoked" };
  if (state === "expired") return { ok: false, reason: "access_expired" };
  if (access.deviceLimit !== null && !deviceKnown && (deviceCount ?? 0) >= access.deviceLimit) {
    return { ok: false, reason: "device_limit" };
  }
  return { ok: true };
}

/** Общая длительность курса — сумма заявленных минут, а не хранимое число: иначе два
 *  автора одного факта разошлись бы при правке урока (правило BI). */
export function courseDuration(lessons: readonly { durationMin: number | null }[]): { lessons: number; minutes: number; partial: boolean } {
  let minutes = 0;
  let known = 0;
  for (const l of lessons) {
    if (l.durationMin !== null) {
      minutes += l.durationMin;
      known += 1;
    }
  }
  return { lessons: lessons.length, minutes, partial: known < lessons.length };
}

/** Следующее место в списке уроков. Порядок правится обменом соседей (приём кадров CE). */
export function nextPosition(lessons: readonly { position: number }[]): number {
  return lessons.reduce((max, l) => Math.max(max, l.position), 0) + 1;
}

/**
 * Продавать курс вправе только хозяин паспорта или тот, кто его создал.
 *
 * Это единственное место, где подключение к паспорту мира ограничено, и ограничено оно
 * там, где товар — **сам файл**: сосед, продающий тот же чай, продаёт свою банку, а
 * сосед, подключившийся к курсу, продавал бы чужое видео и забирал деньги.
 */
export function courseOfferAllowed(
  product: { ownerCompanyId: string | null; createdByCompanyId: string | null; kind: string; lessonCount: number },
  companyId: string,
): boolean {
  if (!isCourseKind(product.kind)) return true;
  // Цифровая позиция без уроков — обычный цифровой товар (ключ, файл по ссылке): правило
  // про чужое видео её не касается.
  if (product.lessonCount === 0) return true;
  const steward = product.ownerCompanyId ?? product.createdByCompanyId;
  return steward !== null && steward === companyId;
}
