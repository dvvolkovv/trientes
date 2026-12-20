/**
 * Реестр модулей кабинета предприятия — одна точка правды (слайс GS, ТЗ «Реестр модулей»).
 *
 * До него видимость плитки зависела **только** от права сотрудника, и кабинет не знал, чем
 * компания занимается: у йога-студии в «Хозяйстве» стояли склады, поставки и заявки о цене.
 * Два классификатора у компании были (вид заведения, отрасль) и не влияли ни на одну плитку.
 *
 * Здесь описано, какие модули бывают, какими видами деятельности они включаются и от чего
 * зависят. Плитки по-прежнему перечислены в одном месте (`company-nav.ts`), у каждой — свой
 * модуль: второй реестр тех же плиток разошёлся бы с первым (болезнь AU).
 *
 * **Храним виды деятельности, а не готовый набор модулей.** Сохрани мы набор — новый модуль,
 * дописанный сюда, не пришёл бы ни одной живой компании, и обещание ТЗ «добавление модуля —
 * это запись в реестре» не выполнялось бы по построению. Набор — производная (`enabledModules`),
 * и у значения один автор (правило BI).
 */

/** Виды деятельности компании. Их выбирает владелец; `food` и `manufacturing` тоже торгуют. */
export const BUSINESS_ACTIVITIES = ["goods", "services", "classes", "food", "lodging", "manufacturing"] as const;
export type BusinessActivity = (typeof BUSINESS_ACTIVITIES)[number];

/** Модули. `core` есть у каждой компании и выключению не подлежит. */
export const MODULE_KEYS = [
  "core",
  "goods",
  "classes",
  "manufacturing",
  "payments",
  "till",
  "cryptoAccounting",
  "accounting",
  "hr",
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

/**
 * Чем включается модуль:
 * - `always` — ядро;
 * - `activity` — сам, когда выбран один из названных видов деятельности;
 * - `owner` — сквозной модуль ТЗ: включён, пока владелец его не выключил. Именно включён, а
 *   не выключен по умолчанию: касса, отчёты и криптоучёт уже работали у живых предприятий, и
 *   выключить их выбором видов деятельности значило бы отнять работающее (то же правило, по
 *   которому пустой список видов показывает всё). Мастер запуска выключит их сам, когда
 *   владелец выберет режим «Только реклама».
 */
export type ModuleDef = {
  key: ModuleKey;
  by: "always" | "activity" | "owner";
  /** Виды деятельности, которые включают модуль сами. */
  activities?: readonly BusinessActivity[];
  /**
   * Что нужно, чтобы модуль работал. Невыполненная зависимость **гасит плитку со словами**,
   * а не прячет её: «модуля нет» и «нужен одобренный KYB» — разные вещи, и второе человек
   * ищет и не находит (дефект класса BG, правило BI).
   */
  requires?: readonly ModuleRequirement[];
};

/** Требование модуля. `module` — другой модуль, `kyb` — одобренная проверка компании. */
export type ModuleRequirement = { kind: "kyb" } | { kind: "module"; any: readonly ModuleKey[] };

export const COMPANY_MODULES: readonly ModuleDef[] = [
  { key: "core", by: "always" },

  // Торговля товарами. Общепит получает её же: у кафе товар — это меню и продукты,
  // а отдельного «меню» как вида карточки в проекте пока нет. Производитель тоже торгует.
  // Склад и снабжение — ровно то, чего не должно быть у йога-студии (критерий 1 ТЗ).
  // Список позиций в этот модуль **не входит**: занятие и услуга — такие же позиции со
  // своим паспортом (реестр типов DG), и у студии плитка «Товары» должна остаться.
  { key: "goods", by: "activity", activities: ["goods", "food", "manufacturing"] },
  { key: "classes", by: "activity", activities: ["classes"] },
  // Паспорта производителя: политики паспорта и подтверждения экспертов. Именно их
  // критерий приёмки ТЗ запрещает показывать кафе и йога-студии.
  { key: "manufacturing", by: "activity", activities: ["manufacturing"] },

  // Сквозные модули: их включает владелец, вид деятельности тут ни при чём.
  // Приём оплаты закрыт до одобрения KYB — критерий приёмки 4 ТЗ. Живых ссылок оплаты
  // в проде ноль (запись FU), поэтому отнять нечего.
  { key: "payments", by: "owner", requires: [{ kind: "kyb" }] },
  // Касса от приёма оплаты **не** зависит, вопреки таблице ТЗ: она пишет чек со слов
  // кассира, а деньги идут мимо платформы (разбор CK). Зависимости у неё нет вовсе:
  // продают и товар, и занятие, и услугу — требование «нужен модуль торговли» закрыло бы
  // кассу мастеру, который принимает оплату за работу.
  { key: "till", by: "owner" },
  { key: "cryptoAccounting", by: "owner", requires: [{ kind: "module", any: ["payments"] }] },
  { key: "accounting", by: "owner" },
  // Персонал и рабочее время (слайс HL). Включается **вместе с бухгалтерией** — так в ТЗ
  // дословно: начисления по табелю это расход на персонал, и считать их отдельно от учёта
  // незачем. Договоры (`staff`) и команда остаются в ядре: HK их уже выложил, и отнимать
  // работающее нельзя (урок GS о сквозных модулях).
  { key: "hr", by: "owner", requires: [{ kind: "module", any: ["accounting"] }] },
];

const MODULE_BY_KEY = new Map<ModuleKey, ModuleDef>(COMPANY_MODULES.map((m) => [m.key, m]));

export function moduleDef(key: ModuleKey): ModuleDef {
  const def = MODULE_BY_KEY.get(key);
  if (!def) throw new Error(`unknown module: ${key}`);
  return def;
}

export function isBusinessActivity(value: unknown): value is BusinessActivity {
  return typeof value === "string" && (BUSINESS_ACTIVITIES as readonly string[]).includes(value);
}

export function isModuleKey(value: unknown): value is ModuleKey {
  return typeof value === "string" && (MODULE_KEYS as readonly string[]).includes(value);
}

/** Поимённые «вкл» и «выкл» владельца поверх автоматического набора. */
export type ModuleOverrides = Partial<Record<ModuleKey, boolean>>;

/**
 * Разбор переопределений из JSONB. Незнакомый ключ выбрасывается (модуль мог исчезнуть из
 * реестра), негодное значение читается как отсутствие записи — тем же правилом, которым
 * `parsePermissions` читает права.
 */
export function parseModuleOverrides(raw: unknown): ModuleOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: ModuleOverrides = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isModuleKey(key) || typeof value !== "boolean") continue;
    if (key === "core") continue; // ядро не выключается
    out[key] = value;
  }
  return out;
}

export function parseActivities(raw: unknown): BusinessActivity[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<BusinessActivity>();
  for (const v of raw) if (isBusinessActivity(v)) seen.add(v);
  return BUSINESS_ACTIVITIES.filter((a) => seen.has(a));
}

/**
 * Какие модули включены. Чистая функция: её читают меню кабинета, экран настроек и тест.
 *
 * **Пустой список видов деятельности означает «показываем всё», а не «ничего не нужно»:**
 * иначе выкладка молча отняла бы кабинет у живых предприятий, которые видов деятельности не
 * называли никогда, и у новой компании до мастера запуска не было бы ни одной плитки
 * хозяйства. Fail-open — то же решение, которым FV даёт незнакомому типу позиции общий
 * минимум. На экране это сказано словами.
 */
export function enabledModules(
  activities: readonly BusinessActivity[],
  overrides: ModuleOverrides = {},
): ModuleKey[] {
  const blank = activities.length === 0;
  const on = new Set<ModuleKey>();
  for (const def of COMPANY_MODULES) {
    if (def.by === "always") {
      on.add(def.key);
      continue;
    }
    if (def.by === "activity") {
      const byActivity = blank || (def.activities ?? []).some((a) => activities.includes(a));
      if (byActivity) on.add(def.key);
      continue;
    }
    // Сквозной модуль включён, пока владелец его не выключил (см. разбор у типа `by`).
    on.add(def.key);
  }
  for (const [key, value] of Object.entries(overrides) as [ModuleKey, boolean][]) {
    if (value) on.add(key);
    else on.delete(key);
  }
  on.add("core");
  return MODULE_KEYS.filter((k) => on.has(k));
}

/** Факты, от которых зависят модули. */
export type ModuleFacts = { kybApproved?: boolean };

/**
 * Почему включённый модуль не работает. `null` — работает.
 * Коды: `kyb` — нужна одобренная проверка компании; `module:<ключ>` — нужен другой модуль.
 */
export function moduleBlocker(
  key: ModuleKey,
  enabled: readonly ModuleKey[],
  facts: ModuleFacts,
): string | null {
  for (const req of moduleDef(key).requires ?? []) {
    if (req.kind === "kyb" && !facts.kybApproved) return "kyb";
    if (req.kind === "module" && !req.any.some((m) => enabled.includes(m))) {
      return `module:${req.any[0]}`;
    }
  }
  return null;
}
