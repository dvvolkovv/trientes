/**
 * Личный профиль человека и уровни видимости его полей (ТЗ универсального
 * профиля, разделы «Публичная страница профиля и CV» и «Уровни видимости»).
 *
 * **Умолчание закрытое.** Открывает человек, а не мы: страница у всех начинает
 * пустой, и это честно — «человек сам решает, что показывать» (ТЗ). Исключение
 * одно: имя входа и аватар видны всегда, потому что по нику человека зовут в
 * команду, он же адрес страницы, а аватар уже стоит рядом с ником везде.
 *
 * **Уровня «контакты» нет, и это сказано словами.** ТЗ называет четыре уровня,
 * второй из них — «те, кого человек добавил в друзья». Модели друзей в проекте
 * нет (решение DF: «запрос доступа и есть знакомство»), а уровень, за которым
 * не стоит ни одной связи, — обещание, а не доступ (правило BE). Появятся
 * друзья — появится уровень.
 */
import { hasLink } from "@/lib/promos/rules";

export const VISIBILITY_LEVELS = ["PUBLIC", "COMPANIES", "PRIVATE"] as const;
export type VisibilityLevel = (typeof VISIBILITY_LEVELS)[number];

/** Кто смотрит. «company» — сотрудник предприятия, где человек состоит. */
export type PersonViewer = "guest" | "company" | "self";

export type PersonFieldKey =
  | "photo"
  | "name"
  | "email"
  | "phone"
  | "city"
  | "languages"
  | "socials"
  | "bio"
  | "experience"
  | "education"
  | "skills"
  | "certificates"
  | "portfolio";

type FieldSpec = { level: VisibilityLevel; cv: boolean };

export const PERSON_FIELDS: Record<PersonFieldKey, FieldSpec> = {
  photo: { level: "PUBLIC", cv: false },
  name: { level: "PRIVATE", cv: false },
  email: { level: "PRIVATE", cv: false },
  phone: { level: "PRIVATE", cv: false },
  city: { level: "PRIVATE", cv: false },
  languages: { level: "PRIVATE", cv: false },
  socials: { level: "PRIVATE", cv: false },
  bio: { level: "PRIVATE", cv: false },
  experience: { level: "PRIVATE", cv: true },
  education: { level: "PRIVATE", cv: true },
  skills: { level: "PRIVATE", cv: true },
  certificates: { level: "PRIVATE", cv: true },
  portfolio: { level: "PRIVATE", cv: true },
};

export const PERSON_FIELD_KEYS = Object.keys(PERSON_FIELDS) as PersonFieldKey[];
export const CV_FIELD_KEYS = PERSON_FIELD_KEYS.filter((k) => PERSON_FIELDS[k].cv);

export function defaultLevel(key: PersonFieldKey): VisibilityLevel {
  return PERSON_FIELDS[key].level;
}

export function isLevel(v: unknown): v is VisibilityLevel {
  return typeof v === "string" && (VISIBILITY_LEVELS as readonly string[]).includes(v);
}

/** Запись без ключа и негодное значение читаются как умолчание (приём BU). */
export function levelOf(visibility: unknown, key: PersonFieldKey): VisibilityLevel {
  if (visibility && typeof visibility === "object" && !Array.isArray(visibility)) {
    const raw = (visibility as Record<string, unknown>)[key];
    if (isLevel(raw)) return raw;
  }
  return defaultLevel(key);
}

export function canSee(level: VisibilityLevel, viewer: PersonViewer): boolean {
  if (viewer === "self") return true;
  if (level === "PUBLIC") return true;
  return level === "COMPANIES" && viewer === "company";
}

/** Запись резюме: один и тот же вид у опыта, образования и сертификатов. */
export type CvEntry = { title: string; org: string; from: string; to: string; note: string };

export const PERSON_LIMITS = {
  bio: 2000,
  entries: 20,
  education: 10,
  skills: 30,
  socials: 8,
  languages: 12,
  text: 120,
  note: 400,
} as const;

export type PersonProfileInput = {
  bio: string | null;
  city: string | null;
  countryCode: string | null;
  languages: string[];
  socials: { url: string }[];
  experience: CvEntry[];
  education: CvEntry[];
  skills: string[];
  certificates: CvEntry[];
  portfolioUrl: string | null;
  visibility: Partial<Record<PersonFieldKey, VisibilityLevel>>;
};

export type PersonParse =
  | { ok: true; value: PersonProfileInput }
  | { ok: false; reason: string };

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * Язык проверяем у платформы, а не своей таблицей: свой список ISO 639-1
 * отстал бы, а частичный отверг бы верный код (разборы BN о часовых зонах и
 * DR о ставках налога). Платформа знает язык, если называет его не кодом.
 */
export function isLanguageCode(code: string): boolean {
  if (!/^[a-z]{2,3}$/.test(code)) return false;
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    return typeof name === "string" && name.toLowerCase() !== code;
  } catch {
    return false;
  }
}

/** Только https и только разборный адрес (правило CP: регулярка читает логин как хост). */
export function parseHttpsUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function parseEntries(raw: unknown, max: number): CvEntry[] | "invalid" | "too_many" {
  if (raw == null) return [];
  if (!Array.isArray(raw)) return "invalid";
  const out: CvEntry[] = [];
  for (const row of raw) {
    if (typeof row !== "object" || row === null) return "invalid";
    const r = row as Record<string, unknown>;
    const entry: CvEntry = {
      title: str(r.title),
      org: str(r.org),
      from: str(r.from),
      to: str(r.to),
      note: str(r.note),
    };
    const filled = entry.title || entry.org || entry.from || entry.to || entry.note;
    // Нажал «добавить» и не стал заполнять — строку пропускаем (приём FB);
    // заполнил, но без названия — отказ вслух: такая запись ничего не говорит.
    if (!filled) continue;
    if (!entry.title) return "invalid";
    if (entry.title.length > PERSON_LIMITS.text) return "invalid";
    if (entry.org.length > PERSON_LIMITS.text) return "invalid";
    if (entry.from.length > 32 || entry.to.length > 32) return "invalid";
    if (entry.note.length > PERSON_LIMITS.note) return "invalid";
    if (hasLink(entry.note) || hasLink(entry.title)) return "invalid";
    out.push(entry);
  }
  if (out.length > max) return "too_many";
  return out;
}

export function parsePersonProfile(raw: unknown): PersonParse {
  if (typeof raw !== "object" || raw === null) return { ok: false, reason: "bad_input" };
  const r = raw as Record<string, unknown>;

  const bio = str(r.bio);
  if (bio.length > PERSON_LIMITS.bio) return { ok: false, reason: "bio_too_long" };
  // Ссылок в тексте нет вовсе: страница публичная, регистрация открытая, и
  // свободная ссылка в ней — ферма ссылок, а не рассказ о себе (решение DB).
  if (bio && hasLink(bio)) return { ok: false, reason: "bio_has_link" };

  const city = str(r.city);
  if (city.length > PERSON_LIMITS.text) return { ok: false, reason: "city_too_long" };
  const countryCode = str(r.countryCode).toUpperCase();
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) return { ok: false, reason: "country_invalid" };

  const langRaw = Array.isArray(r.languages) ? r.languages : [];
  const languages: string[] = [];
  for (const item of langRaw) {
    const code = str(item).toLowerCase();
    if (!code) continue;
    if (!isLanguageCode(code)) return { ok: false, reason: "language_invalid" };
    if (!languages.includes(code)) languages.push(code);
  }
  if (languages.length > PERSON_LIMITS.languages) return { ok: false, reason: "languages_too_many" };

  const socialsRaw = Array.isArray(r.socials) ? r.socials : [];
  const socials: { url: string }[] = [];
  for (const row of socialsRaw) {
    const value = typeof row === "object" && row !== null ? str((row as Record<string, unknown>).url) : str(row);
    if (!value) continue;
    const url = parseHttpsUrl(value);
    if (!url) return { ok: false, reason: "social_invalid" };
    if (!socials.some((s) => s.url === url)) socials.push({ url });
  }
  if (socials.length > PERSON_LIMITS.socials) return { ok: false, reason: "socials_too_many" };

  const skillsRaw = Array.isArray(r.skills) ? r.skills : [];
  const skills: string[] = [];
  for (const item of skillsRaw) {
    const value = str(item);
    if (!value) continue;
    if (value.length > PERSON_LIMITS.text) return { ok: false, reason: "skill_too_long" };
    if (!skills.includes(value)) skills.push(value);
  }
  if (skills.length > PERSON_LIMITS.skills) return { ok: false, reason: "skills_too_many" };

  const experience = parseEntries(r.experience, PERSON_LIMITS.entries);
  if (experience === "invalid") return { ok: false, reason: "experience_invalid" };
  if (experience === "too_many") return { ok: false, reason: "experience_too_many" };
  const education = parseEntries(r.education, PERSON_LIMITS.education);
  if (education === "invalid") return { ok: false, reason: "education_invalid" };
  if (education === "too_many") return { ok: false, reason: "education_too_many" };
  const certificates = parseEntries(r.certificates, PERSON_LIMITS.entries);
  if (certificates === "invalid") return { ok: false, reason: "certificates_invalid" };
  if (certificates === "too_many") return { ok: false, reason: "certificates_too_many" };

  const portfolioRaw = str(r.portfolioUrl);
  let portfolioUrl: string | null = null;
  if (portfolioRaw) {
    portfolioUrl = parseHttpsUrl(portfolioRaw);
    if (!portfolioUrl) return { ok: false, reason: "portfolio_invalid" };
  }

  const visibility: Partial<Record<PersonFieldKey, VisibilityLevel>> = {};
  if (r.visibility != null) {
    if (typeof r.visibility !== "object" || Array.isArray(r.visibility)) {
      return { ok: false, reason: "visibility_invalid" };
    }
    for (const [key, value] of Object.entries(r.visibility as Record<string, unknown>)) {
      if (!(PERSON_FIELD_KEYS as string[]).includes(key)) continue;
      // Негодный уровень не пропускаем молча: он покрасил бы поле не тем.
      if (!isLevel(value)) return { ok: false, reason: "level_invalid" };
      visibility[key as PersonFieldKey] = value;
    }
  }

  return {
    ok: true,
    value: {
      bio: bio || null,
      city: city || null,
      countryCode: countryCode || null,
      languages,
      socials,
      experience,
      education,
      skills,
      certificates,
      portfolioUrl,
      visibility,
    },
  };
}

export type StoredPersonProfile = {
  bio?: string | null;
  city?: string | null;
  countryCode?: string | null;
  languages?: string[];
  socials?: unknown;
  experience?: unknown;
  education?: unknown;
  skills?: string[];
  certificates?: unknown;
  portfolioUrl?: string | null;
  visibility?: unknown;
};

export type PersonCardUser = {
  name?: string | null;
  username?: string | null;
  image?: string | null;
  email?: string | null;
  phone?: string | null;
};

export type PersonCard = {
  username: string | null;
  image: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  countryCode: string | null;
  languages: string[];
  socials: { url: string }[];
  bio: string | null;
  experience: CvEntry[];
  education: CvEntry[];
  skills: string[];
  certificates: CvEntry[];
  portfolioUrl: string | null;
};

const entriesOf = (raw: unknown): CvEntry[] => {
  const parsed = parseEntries(raw, Number.MAX_SAFE_INTEGER);
  return parsed === "invalid" || parsed === "too_many" ? [] : parsed;
};

/**
 * Что видно этому зрителю. Одно место на обе поверхности — публичную страницу и
 * предпросмотр «как меня видят»: второй набор правил разошёлся бы с первым
 * (урок BX о двух сборках одной витрины).
 */
export function visibleProfile(
  profile: StoredPersonProfile | null,
  user: PersonCardUser,
  viewer: PersonViewer,
): PersonCard {
  const vis = profile?.visibility ?? {};
  const show = (key: PersonFieldKey): boolean => canSee(levelOf(vis, key), viewer);
  const socials = Array.isArray(profile?.socials)
    ? (profile?.socials as unknown[])
        .map((row) => (typeof row === "object" && row !== null ? str((row as Record<string, unknown>).url) : ""))
        .filter(Boolean)
        .map((url) => ({ url }))
    : [];
  return {
    // Имя входа и аватар — всегда: по нику зовут в команду, и он же адрес.
    username: user.username ?? null,
    image: show("photo") ? (user.image ?? null) : null,
    name: show("name") ? (user.name ?? null) : null,
    email: show("email") ? (user.email ?? null) : null,
    phone: show("phone") ? (user.phone ?? null) : null,
    city: show("city") ? (profile?.city ?? null) : null,
    countryCode: show("city") ? (profile?.countryCode ?? null) : null,
    languages: show("languages") ? (profile?.languages ?? []) : [],
    socials: show("socials") ? socials : [],
    bio: show("bio") ? (profile?.bio ?? null) : null,
    experience: show("experience") ? entriesOf(profile?.experience) : [],
    education: show("education") ? entriesOf(profile?.education) : [],
    skills: show("skills") ? (profile?.skills ?? []) : [],
    certificates: show("certificates") ? entriesOf(profile?.certificates) : [],
    portfolioUrl: show("portfolio") ? (profile?.portfolioUrl ?? null) : null,
  };
}

/**
 * То же резюме без контактов (слайс GG, ТЗ § «CV в чате»: «полное CV, без
 * контактов»). Срезается ровно то, чем с человеком связываются помимо
 * платформы: почта, телефон и соцсети. Остальное — его работа, и прятать её у
 * «без контактов» было бы третьим уровнем, которого ТЗ не называет.
 */
export function withoutContacts(card: PersonCard): PersonCard {
  return { ...card, email: null, phone: null, socials: [] };
}

/** Есть ли что показать этому зрителю: пустая страница говорит это словами. */
export function hasAnything(card: PersonCard): boolean {
  return Boolean(
    card.name ||
      card.bio ||
      card.city ||
      card.email ||
      card.phone ||
      card.languages.length ||
      card.socials.length ||
      card.experience.length ||
      card.education.length ||
      card.skills.length ||
      card.certificates.length ||
      card.portfolioUrl,
  );
}
