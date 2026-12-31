/**
 * Мастер запуска предприятия (слайс GT, ТЗ «Мастер запуска бизнеса», критерий приёмки
 * этапа 1 «7 шагов, только нужные компании»).
 *
 * **Мастер — указатель, а не новые формы.** Дословно приём лестницы товара (BM): все формы
 * остаются на своих местах, мастер отвечает на один вопрос — что уже сделано и куда идти
 * дальше. Вторых форм не заводим (правило BW о двух дверях к одной настройке).
 *
 * Отсюда главное свойство: **ни одной новой колонки**. Состояние шага выводится из фактов,
 * как уровень паспорта (DG), видимость предложения (BC) и присутствие на карте (CT). Поэтому
 * «пропустить шаг» и «я закончил запуск» не выражаются и не нужны: галочка, поставленная
 * рукой, разошлась бы с фактами в первый же день (правило BI).
 */
import { moduleBlocker, type ModuleFacts, type ModuleKey } from "@/lib/modules/registry";

/**
 * Семь шагов дословно по ТЗ плюс подключение учёта (слайс KG, ТЗ шаг 2: «кто ведёт
 * учёт»). Наличие — не шаг, а недостающее внутри «Позиций».
 */
export const LAUNCH_STEPS = [
  "profile",
  "activities",
  "place",
  "items",
  "marketing",
  "payments",
  "books",
  "publish",
] as const;
export type LaunchStepKey = (typeof LAUNCH_STEPS)[number];

/**
 * Состояний четыре, а не три. `waiting` — новое и обязательное: предприятие на модерации и
 * документы на проверке ждут человека платформы, и звать владельца «сделайте что-нибудь»
 * там, где делать нечего, — та же неправда, что погасшая без объяснения кнопка (дефект BG).
 * `blocked` остаётся за невыполненной зависимостью модуля (GS).
 */
export type LaunchState = "done" | "todo" | "waiting" | "blocked";

export type LaunchStep = {
  key: LaunchStepKey;
  state: LaunchState;
  /** Чего не хватает. Ключи переводятся на экране, как `missing` лестницы BM. */
  missing?: string[];
  /** Почему шаг пока ни на что не повлияет: код зависимости модуля (`kyb`, `module:…`). */
  blockedBy?: string;
  /** Шаг не входит в счёт полосы: без него запуск состоялся. */
  optional?: true;
};

/** Состояние проверки предприятия — строка внутри шага данных, а не свой шаг (см. § 3 спеки). */
export type KybState = "none" | "waiting" | "approved" | "rejected";

export type LaunchInput = {
  /** Включённые модули: шаги, которых у компании нет, мастер не показывает (ТЗ). */
  modules: readonly ModuleKey[];
  moduleFacts: ModuleFacts;
  profile: { displayName: string; legalName: string; countryCode: string; city: string };
  kyb: KybState;
  /** Названа ли хотя бы одна деятельность. */
  activitiesNamed: boolean;
  card: { description: string; logoUrl: string };
  /** Живые точки: одобренные и не снятые надзором. Онлайн-точка считается (правило CT). */
  livePoints: number;
  /** Опубликованные паспорта со своей живой ценой. */
  pricedItems: number;
  /** Остаток на своих полках — наличие у торговли. */
  stockQty: number;
  /** Будущие занятия — наличие у занятий (ТЗ: «вместо склада — расписание»). */
  futureSlots: number;
  marketing: { promos: number; ads: number; cashback: boolean };
  /** Живая ссылка оплаты (слайс CP). */
  payLinkLive: boolean;
  /** Подключён ли Trientes Books (слайс KG). */
  booksConnected: boolean;
  /** Публикация: решение модератора по заявке и надзор. */
  listing: { status: "PENDING" | "APPROVED" | "REJECTED"; suspended: boolean };
};

function stateOf(done: boolean, missing: string[]): LaunchStep["state"] {
  return done && missing.length === 0 ? "done" : "todo";
}

export function launchSteps(input: LaunchInput): LaunchStep[] {
  const steps: LaunchStep[] = [];

  // 1. Данные компании. Проверка (KYB) — строка внутри шага, в счёт его состояния не
  // входит: одобрение не нужно ни для публикации, ни для продажи, оно нужно ровно для
  // приёма оплаты, и так уже записано в реестре модулей (правило BE).
  const profileMissing: string[] = [];
  if (!input.profile.displayName.trim()) profileMissing.push("displayName");
  if (!input.profile.legalName.trim()) profileMissing.push("legalName");
  if (!input.profile.countryCode.trim()) profileMissing.push("country");
  if (!input.profile.city.trim()) profileMissing.push("city");
  steps.push({ key: "profile", state: stateOf(true, profileMissing), missing: profileMissing });

  // 2. Виды деятельности и режим работы. Пустой список означает «показываем всё» (GS), то
  // есть кабинет работает, но отсеивания нет — шаг не пройден.
  steps.push({ key: "activities", state: input.activitiesNamed ? "done" : "todo" });

  // 3. Карточка и точка на карте. Онлайн-точка считается местом: предприятию без адреса
  // гнать булавку на карту незачем (правило CT).
  const placeMissing: string[] = [];
  if (!input.card.description.trim()) placeMissing.push("description");
  if (!input.card.logoUrl.trim()) placeMissing.push("logo");
  if (input.livePoints < 1) placeMissing.push("point");
  steps.push({ key: "place", state: stateOf(true, placeMissing), missing: placeMissing });

  // 4. Позиции. Наличие внутри шага и зависит от модулей: остаток у торговли, занятие у
  // занятий. У того, кто не торгует и не ведёт занятий (услуга по заказу), наличия нет
  // вовсе — просить его значило бы просить выдумку (правило BC о служебных единицах).
  const itemsMissing: string[] = [];
  if (input.pricedItems < 1) itemsMissing.push("item");
  else {
    if (input.modules.includes("goods") && input.stockQty <= 0) itemsMissing.push("stock");
    if (input.modules.includes("classes") && input.futureSlots < 1) itemsMissing.push("schedule");
  }
  steps.push({ key: "items", state: stateOf(true, itemsMissing), missing: itemsMissing });

  // 5. Маркетинг — по желанию: запуск состоялся и без акции (правило AA о строке, которая
  // висит всегда и потому не читается).
  const marketingDone =
    input.marketing.promos > 0 || input.marketing.ads > 0 || input.marketing.cashback;
  steps.push({ key: "marketing", state: marketingDone ? "done" : "todo", optional: true });

  // 6. Приём оплаты. Шага нет вовсе, если модуль выключен (режим «Только реклама» — ТЗ:
  // «шаги, которых нет у компании по её модулям, мастер не показывает»). Невыполненная
  // зависимость гасит шаг **тем же** правилом, которым гаснет плитка (GS): два правила об
  // одном разошлись бы.
  if (input.modules.includes("payments")) {
    const blocker = moduleBlocker("payments", input.modules, input.moduleFacts);
    steps.push(
      blocker
        ? { key: "payments", state: "blocked", blockedBy: blocker }
        : { key: "payments", state: input.payLinkLive ? "done" : "todo" },
    );
  }

  // 7. Учёт — по желанию и только при включённой бухгалтерии: журнал работает и без
  // сервиса, а шаг, которого у компании нет по модулям, мастер не показывает (ТЗ).
  if (input.modules.includes("accounting")) {
    steps.push({ key: "books", state: input.booksConnected ? "done" : "todo", optional: true });
  }

  // 8. Публикация. Снятое надзором предприятие — не «не сделано»: решение приняла
  // платформа, и чинит его человек платформы (правило AR).
  const listingState: LaunchState = input.listing.suspended
    ? "blocked"
    : input.listing.status === "APPROVED"
      ? "done"
      : input.listing.status === "PENDING"
        ? "waiting"
        : "todo";
  steps.push(
    listingState === "blocked"
      ? { key: "publish", state: "blocked", blockedBy: "suspended" }
      : { key: "publish", state: listingState },
  );

  return steps;
}

/**
 * Сколько обязательных шагов пройдено. Маркетинг в счёт не идёт: иначе «6 из 7» висело бы
 * вечно у того, кто акций не ведёт, и полоса перестала бы что-либо значить.
 *
 * `waiting` сделанным не считается, но и не мешает: запуск завершён, когда не осталось
 * шага, который ждёт **владельца**.
 */
export function launchProgress(steps: LaunchStep[]): { done: number; total: number } {
  const required = steps.filter((s) => !s.optional);
  return { done: required.filter((s) => s.state === "done").length, total: required.length };
}

/** Остался ли шаг, который ждёт именно владельца. По нему решается, звать ли его с карточки. */
export function launchPending(steps: LaunchStep[]): boolean {
  return steps.some((s) => !s.optional && s.state === "todo");
}
