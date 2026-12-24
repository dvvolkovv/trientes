/**
 * Мастер личной карточки (слайс IL; ТЗ аналитика, этап 2 — «мастер личной
 * карточки из 6 шагов», прототип 24.12.2026, согласован владельцем).
 *
 * **Состояние шага выводится из фактов, а не хранится** — тот же приём, что у
 * мастера запуска предприятия (GT) и уровня паспорта (DG). Отметка «шаг пройден»
 * разошлась бы с данными в первый же день: человек поставил фото мастером, потом
 * снял его в профиле — и полоса обязана это видеть.
 *
 * Отсюда и честное следствие: «пропустить» ничего не записывает. Пропущенный шаг
 * остаётся незаполненным, и кабинет предложит его снова (так в прототипе: «подскажем
 * в кабинете»).
 */

export const CARD_STEPS = ["name", "photo", "place", "interests", "permissions", "visibility"] as const;
export type CardStep = (typeof CARD_STEPS)[number];

/** Обязательный шаг один: без имени к человеку не обратиться ни в одной нитке. */
export const REQUIRED_STEPS: ReadonlySet<CardStep> = new Set(["name"]);

export type CardFacts = {
  firstName: string | null;
  image: string | null;
  city: string | null;
  countryCode: string | null;
  interests: number;
  /** Человек назвал дневной предел или включил пуш в этом браузере хоть раз. */
  notifyDailyLimit: number | null;
  pushSubscriptions: number;
  /** Уровни видимости профиля в том виде, как лежат в базе. */
  visibility: unknown;
};

export function stepDone(step: CardStep, f: CardFacts): boolean {
  switch (step) {
    case "name":
      return Boolean(f.firstName?.trim());
    case "photo":
      return Boolean(f.image);
    case "place":
      return Boolean(f.city?.trim() || f.countryCode);
    case "interests":
      return f.interests > 0;
    case "permissions":
      return f.notifyDailyLimit != null || f.pushSubscriptions > 0;
    case "visibility": {
      // Шаг считается пройденным, когда человек сам назвал уровень хотя бы
      // одного из двух полей шага. Умолчание («только я») — не его решение.
      const v = f.visibility;
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const keys = Object.keys(v as Record<string, unknown>);
      return keys.includes("name") || keys.includes("city");
    }
  }
}

export type CardProgress = {
  done: CardStep[];
  /** Доля пройденных шагов, целыми процентами. */
  percent: number;
  /** Первый незаполненный шаг — его и предлагает кабинет. */
  next: CardStep | null;
};

export function cardProgress(f: CardFacts): CardProgress {
  const done = CARD_STEPS.filter((s) => stepDone(s, f));
  const next = CARD_STEPS.find((s) => !done.includes(s)) ?? null;
  return { done, percent: Math.round((done.length / CARD_STEPS.length) * 100), next };
}

export function parseCardStep(raw: unknown): CardStep | null {
  return typeof raw === "string" && (CARD_STEPS as readonly string[]).includes(raw) ? (raw as CardStep) : null;
}

/** Цель, с которой человек пришёл (кнопки-двери главной). */
export const CARD_GOALS = ["buy", "pro", "biz"] as const;
export type CardGoal = (typeof CARD_GOALS)[number];

export function parseCardGoal(raw: unknown): CardGoal | null {
  return typeof raw === "string" && (CARD_GOALS as readonly string[]).includes(raw) ? (raw as CardGoal) : null;
}

/** Куда ведёт главная кнопка экрана «Карточка готова». Двери существующие (правило BW). */
export function goalHref(goal: CardGoal, locale: string): string {
  switch (goal) {
    case "buy":
      return `/${locale}/crypto-map`;
    case "pro":
      return `/${locale}/cabinet/specialist`;
    case "biz":
      return `/${locale}/cabinet/companies/new`;
  }
}

/** Адрес мастера после регистрации: возврат и цель уезжают параметрами. */
export function welcomeHref(locale: string, next: string, goal: CardGoal | null): string {
  const q = new URLSearchParams();
  if (next !== `/${locale}/cabinet`) q.set("next", next);
  if (goal) q.set("goal", goal);
  const qs = q.toString();
  return `/${locale}/cabinet/welcome${qs ? `?${qs}` : ""}`;
}
