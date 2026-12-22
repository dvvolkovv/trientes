/**
 * Реестр справок «ℹ Что это?» (ТЗ аналитика, раздел «Справка у каждой кнопки»).
 *
 * Ключ справки стоит у записи плитки и у шага мастера — дословно задача ТЗ «ключ
 * справки в реестре модулей и картах плиток». Сам текст живёт в файлах переводов:
 * ключу нужны слова на тринадцати языках, а строка из базы вышла бы на экран
 * пустой (развилка DX, болезнь AU).
 *
 * Ключи личного кабинета и кабинета предприятия разведены приставкой `me-`/`co-`
 * нарочно: `payments`, `classes`, `passes` и `priceRequests` есть в обоих
 * реестрах и означают **разные вещи** — у человека это свой приём платежей (IA) и
 * свои записи на занятия, у предприятия — приём платежей магазина (CP) и
 * расписание, которое он ведёт. Один ключ на две вещи это болезнь BQ.
 *
 * Видео ТЗ просит, и его здесь нет: своего обработчика видео на машине нет
 * (`ffprobe` отсутствует — правило BB, повторено в BZ и DE), службы «текст →
 * запись экрана с подсветкой» не существует ни одной, а строка «видео скоро» —
 * обещание, а не справка (правило BI). Сказано на самой странице.
 */

import { CABINET_TILES } from "@/lib/cabinet/personal-nav";
import { COMPANY_TILES } from "@/lib/cabinet/company-nav";
import { LAUNCH_STEPS, type LaunchStepKey } from "@/lib/modules/launch";

/** Сколько шагов у карточки: ТЗ просит «3–5 шагов». */
export type HelpSteps = 3 | 4 | 5;

export type HelpScope = "me" | "co" | "launch";

export type HelpCardDef = {
  /** Ключ справки, он же отрезок адреса `/{locale}/help/<key>`. */
  key: string;
  /** Чей это раздел: личный кабинет, кабинет предприятия, мастер запуска. */
  scope: HelpScope;
  /**
   * Подпись раздела — **та же строка**, которой подписана плитка или шаг мастера.
   * Своего названия у справки нет нарочно: одна вещь двумя именами это болезнь BQ.
   */
  labelKey: string;
  /** Число шагов: в переводах лежат `help.card.<key>.s1…sN`. */
  steps: HelpSteps;
  /**
   * Путь «Попробовать» — относительный, потому что адрес раздела предприятия
   * знает только страница: в нём стоит номер самого предприятия. Сборкой адреса
   * занимается `helpTryHref`, у значения один автор (правило BI).
   * `null` — вести некуда (готовый внешний адрес или группа).
   */
  tryPath: string | null;
  /** Готовый адрес целиком (плитка личного кабинета, ведущая в админку). */
  externalHref?: string;
  /**
   * Модуль, который эта справка открывает. Стоит только у модулей с согласием:
   * ТЗ требует «справка показывается сама перед включением» — поэтому кнопка
   * включения живёт на странице справки, а не на экране модулей.
   */
  enablesModule?: "payments" | "till" | "accounting" | "cryptoAccounting" | "hr";
};

/** Модули, которые включаются только через справку (ТЗ: функции с согласием). */
export const CONSENT_MODULES = ["payments", "till", "accounting", "cryptoAccounting", "hr"] as const;
export type ConsentModule = (typeof CONSENT_MODULES)[number];

/** Приставка ключа справки по месту: личный кабинет, предприятие, мастер запуска. */
export const helpKeyForPersonalTile = (tileKey: string) => `me-${kebab(tileKey)}`;
export const helpKeyForCompanyTile = (tileKey: string) => `co-${kebab(tileKey)}`;
export const helpKeyForLaunchStep = (step: LaunchStepKey) => `launch-${step}`;

/** `brandQr` → `brand-qr`: в адресе заглавных букв не держим. */
function kebab(key: string): string {
  return key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

/**
 * Сколько шагов у какой карточки. Карточка без записи здесь получает три шага:
 * три — это нижняя граница ТЗ, и забытая запись даёт короткую справку, а не
 * отсутствие справки (fail-open, приём GS).
 */
const STEP_COUNT: Record<string, HelpSteps> = {
  "me-payments": 4,
  "me-specialist": 4,
  "me-self-employed": 4,
  "co-payments": 5,
  "co-accounting": 4,
  "co-sales": 4,
  "co-products": 4,
  "launch-profile": 4,
  "launch-payments": 5,
  "launch-publish": 4,
  "co-timesheet": 4,
};

/** Какие справки включают модуль (ТЗ: обязательный показ перед включением). */
const ENABLES: Record<string, ConsentModule> = {
  "co-payments": "payments",
  "co-sales": "till",
  "co-accounting": "accounting",
  "co-crypto": "cryptoAccounting",
  "co-timesheet": "hr",
};

function cardFor(
  key: string,
  scope: HelpScope,
  labelKey: string,
  tryPath: string | null,
  externalHref?: string,
): HelpCardDef {
  const enablesModule = ENABLES[key];
  return {
    key,
    scope,
    labelKey,
    steps: STEP_COUNT[key] ?? 3,
    tryPath,
    ...(externalHref ? { externalHref } : {}),
    ...(enablesModule ? { enablesModule } : {}),
  };
}

/**
 * Все справки проекта. Собирается из тех же реестров, по которым рисуются плитки,
 * — второй список разошёлся бы с первым в день, когда плитку добавят (болезнь AU).
 */
export const HELP_CARDS: HelpCardDef[] = [
  ...CABINET_TILES.map((t) =>
    t.external
      ? cardFor(helpKeyForPersonalTile(t.key), "me", t.labelKey, null, t.path)
      : cardFor(helpKeyForPersonalTile(t.key), "me", t.labelKey, t.path),
  ),
  ...COMPANY_TILES.map((t) =>
    cardFor(helpKeyForCompanyTile(t.key), "co", `business.tiles.${t.key}`, t.path),
  ),
  ...LAUNCH_STEPS.map((s) =>
    cardFor(helpKeyForLaunchStep(s), "launch", `business.launch.step.${s}`, "start"),
  ),
];

const BY_KEY = new Map(HELP_CARDS.map((c) => [c.key, c]));

/** Справка по ключу. Незнакомый ключ — `null`: страница тогда 404 (правило DH). */
export function helpCard(key: string): HelpCardDef | null {
  return BY_KEY.get(key) ?? null;
}

/** Номера шагов карточки: `[1, 2, 3]`. */
export function stepNumbers(card: HelpCardDef): number[] {
  return Array.from({ length: card.steps }, (_, i) => i + 1);
}

/**
 * Адрес кнопки «Попробовать». У раздела предприятия нужен его номер: без него
 * кнопки нет вовсе — ссылка в никуда хуже её отсутствия (правило BI).
 */
export function helpTryHref(
  card: HelpCardDef,
  locale: string,
  companyId: string | null,
): string | null {
  if (card.externalHref) return card.externalHref;
  if (!card.tryPath) return null;
  if (card.scope === "me") return `/${locale}/cabinet/${card.tryPath}`;
  if (!companyId) return null;
  return `/${locale}/cabinet/companies/${companyId}/${card.tryPath}`;
}

/**
 * Ключ справки, которой включается модуль с согласием. Обратный поиск по тому же
 * реестру `ENABLES` — второй таблицы «модуль → справка» не заводим (болезнь AU).
 */
export function helpKeyForConsentModule(module: ConsentModule): string {
  const found = Object.entries(ENABLES).find(([, m]) => m === module);
  if (!found) throw new Error(`no help card enables module ${module}`);
  return found[0];
}
