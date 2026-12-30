/**
 * Карта разделов кабинета предприятия: три группы и десять плиток (слайсы BM, BY).
 *
 * Карта одна и чистая — по ней рисуются и плитки групп, и плитки внутри группы, и
 * ею же сверяется полнота в тесте: раздел прав, до которого в кабинете не добраться,
 * это право без двери (прецедент `tests/merchant-labels.test.ts`).
 *
 * Почему два уровня, а не девять плиток подряд: владелец сказал про нынешнюю ленту
 * ссылок «очень тяжёлый дизайн». Девять квадратов под карточкой — это четыре с
 * половиной экрана телефона, и выбор из девяти равноправных вещей человек не делает,
 * он сначала выбирает, про что сейчас думает.
 */
import type { LineIconName } from "@/lib/ui/line-icons";
import { can, type TeamPermissions, type TeamSection } from "@/lib/company-team/permissions";
import { moduleBlocker, type ModuleFacts, type ModuleKey } from "@/lib/modules/registry";

export const COMPANY_GROUPS = ["showcase", "household", "order"] as const;
export type CompanyGroupKey = (typeof COMPANY_GROUPS)[number];

/**
 * Знаки групп — из того же набора, что знаки плиток (слайс GU). Совпадение знака
 * группы со знаком плитки внутри неё допустимо, когда смысл один («Команда и
 * порядок» и «Команда» — люди), но внутри одного реестра повторов нет: это и
 * проверяет `tests/cabinet-icons.test.ts`.
 */
export const GROUP_ICONS: Record<CompanyGroupKey, LineIconName> = {
  showcase: "globe",
  household: "box",
  order: "people",
};

export type CompanyTileDef = {
  key: string;
  group: CompanyGroupKey;
  /**
   * Модуль, которому плитка принадлежит (слайс GS). Модуль не включён — плитки нет вовсе
   * (критерий приёмки 1 ТЗ: йога-студия не видит склад). Поле обязательное: плитка без
   * модуля молча показывалась бы всем, а должна падать на сборке (правило BE).
   */
  module: ModuleKey;
  /**
   * Знак на плитке — имя из закрытого набора линейных знаков
   * (`src/lib/ui/line-icons.ts`). Прежде это была строка-эмодзи, и повторов было
   * восемь: 🧾 стоял и у кассы, и у журнала, 🤝 — сразу у трёх разделов. ТЗ
   * просит «значок = один смысл, без повторов»; имя из набора делает повтор
   * видимым глазом и проверяемым тестом, а эмодзи рядом с линейными знаками
   * карточки читались как наклейки из другой программы (разбор CV).
   */
  icon: LineIconName;
  /** Раздел прав, которым плитка охраняется. */
  section: TeamSection;
  /**
   * Второй раздел, который тоже открывает плитку (слайс HO). Заведён ради бухгалтерии:
   * её экран виден и носителю `reports` (журнал и выгрузка — HJ), и носителю `tax`
   * (валюта учёта и закрытие периода), и держать плитку на одном праве значило бы, что
   * налоговый консультант не находит того, что он закрывает. Второй раздел тут не
   * расширение прав: страница спрашивает ровно те же два права.
   */
  alsoSection?: TeamSection;
  /** Путь внутри `/cabinet/companies/<id>/`. */
  path: string;
  /**
   * Видно всем членам независимо от права. Только у задач: свои задачи есть у
   * каждого, и поручение, которого исполнитель не видит, — не поручение (BF).
   */
  everyone?: true;
  /** Видно только владельцу: команда и журнал правами не настраиваются (BE). */
  ownerOnly?: true;
  /**
   * Видно только предприятию с признаком эксперта (слайс FD). Плитка, за которой у
   * обычного предприятия нет ничего, — дверь в пустоту (правило BI).
   */
  expertOnly?: true;
  /**
   * Видно и тому, у кого в этом разделе есть **своя работа** (слайс FI). Не `everyone`:
   * у задач своя работа есть у каждого по построению, а назначенные занятия бывают или
   * нет, и плитка у кладовщика, которому их никто не поручал, вела бы в пустой список.
   * Не своё право: право, которое выдают не за работу, а за наличие работы, — не право
   * (правило BE). Признак стоит только у `classes`: абонементы инструктору не
   * принадлежат — он ведёт занятие, а не выдаёт пропуска.
   */
  selfWork?: true;
};

export const COMPANY_TILES: CompanyTileDef[] = [
  { key: "points", group: "showcase", module: "core", icon: "pin", section: "points", path: "points" },
  // Приём платежей (слайс CP). Своего раздела прав не заводим: это право, которым
  // меняется получатель денег, и настройке ролями оно не подлежит — как команда, KYB
  // и удаление предприятия (решение BE). Поэтому `ownerOnly`, как у журнала.
  { key: "payments", group: "showcase", module: "payments", icon: "card", section: "card", path: "payments", ownerOnly: true },
  { key: "products", group: "showcase", module: "core", icon: "bag", section: "products", path: "products" },
  // Свои группы витрины (слайс JT): полки страницы магазина, а не ветки каталога.
  // Своего раздела прав нет — это способ показать свои же позиции, право `products`.
  { key: "shopGroups", group: "showcase", module: "core", icon: "list", section: "products", path: "groups" },
  // Правила продажи — документ с версиями (слайс HC, ТЗ «Правила продажи»). Раздел
  // прав `card`: это не получатель денег, как ссылка оплаты (CP), а свойство
  // документа предприятия — дословно решение DR о налоговых полях.
  { key: "terms", group: "showcase", module: "core", icon: "doc", section: "card", path: "terms" },
  { key: "pricing", group: "showcase", module: "core", icon: "tag", section: "pricing", path: "loyalty" },
  { key: "promos", group: "showcase", module: "core", icon: "megaphone", section: "promos", path: "promos" },
  // Баннер карточки (слайс BY). Своего раздела прав не заводим: реклама — работа
  // маркетолога, а `promos` уже его. Отдельная плитка, потому что акция и баннер —
  // разные вещи: акцию рассылают с лимитами, баннер стоит на витрине.
  { key: "ads", group: "showcase", module: "core", icon: "image", section: "promos", path: "ads" },
  // Фирменный QR (слайс HD, ТЗ «Фирменный QR-код с логотипом»). Право `promos`: ТЗ
  // ставит настройку в «Маркетинг», наклейки и плакаты делает маркетолог, а пятнадцатого
  // раздела прав не заводим (правило BE). Модуль `core`: свой код показывают и студия
  // билетом, и лавка чеком.
  { key: "brandQr", group: "showcase", module: "core", icon: "qr", section: "promos", path: "brand-qr" },
  // Переписка с покупателем — лицо магазина наружу, поэтому витрина, а не «порядок» (BQ).
  { key: "customers", group: "showcase", module: "core", icon: "mail", section: "customers", path: "inbox" },
  // Отзывы и вопросы покупателей (слайс DM, ТЗ WPP 5 и 10). Своего раздела прав нет —
  // работает `customers`: это то же лицо магазина, и право «отвечать» без права
  // «видеть, что сказали» было бы правом вслепую. Плитка отдельная от переписки:
  // одну открывают, чтобы ответить лично, другую — чтобы увидеть, что говорят публично.
  { key: "reviews", group: "showcase", module: "core", icon: "star", section: "customers", path: "reviews" },
  // Покупатели: сегменты и карточка человека (слайс CN). Своего раздела прав не
  // заводим — это то же лицо магазина, повёрнутое к тому же человеку, и право
  // «отвечать покупателю» без права «знать, кто он» было бы правом вслепую.
  // Плитка отдельная, потому что переписка и сегменты — разные работы: одну открывают,
  // чтобы ответить, другую — чтобы решить, кому написать.
  { key: "crm", group: "showcase", module: "core", icon: "user", section: "customers", path: "customers" },

  // Касса (слайс CK). Группа «хозяйство»: продажа — операционная работа, а не витрина.
  { key: "sales", group: "household", module: "till", icon: "receipt", section: "sales", path: "sales" },
  // Возвраты (слайс HN, ТЗ «Правила продажи, возвраты и споры»). Своего раздела прав не
  // заводим — работает `sales`: принять возврат значит **отменить чек**, то есть это
  // касса, а не переписка с покупателем (`customers` был бы правом вслепую). Плитка
  // отдельная от кассы: одну открывают, чтобы продать, другую — чтобы ответить на заявку.
  // Подарочные сертификаты (слайс IU): продать и погасить их — работа кассы, поэтому
  // право `sales` и модуль кассы. Плитка своя: сертификат — долг магазина, и его остаток
  // смотрят отдельно от сегодняшних чеков.
  { key: "certificates", group: "household", module: "till", icon: "voucher", section: "sales", path: "certificates" },
  { key: "returns", group: "household", module: "till", icon: "swap", section: "sales", path: "returns" },
  // Отчётность (слайс CL). Та же группа «хозяйство», рядом с кассой: сводка считается
  // по её чекам, и смотрят их один за другим.
  { key: "reports", group: "household", module: "accounting", icon: "chart", section: "reports", path: "reports" },
  // Криптоучёт (слайс CR, ТЗ 6.8). Своего раздела прав не заводим — работает `reports`:
  // книга монет это бухгалтерия, и ведёт её тот же человек, который видит чеки и
  // выгружает их для консультанта. Плитка отдельная от отчётности, потому что это две
  // разные работы: одну открывают, чтобы посчитать выручку, другую — чтобы сойтись по
  // монетам.
  { key: "crypto", group: "household", module: "cryptoAccounting", icon: "crypto", section: "reports", path: "crypto" },
  // Бухгалтерия (слайс HJ, ТЗ «Админка „Бухгалтерия“»): первичные документы и журнал
  // проводок. Тот же раздел прав `reports`, что у отчётности и криптоучёта — книга
  // проводок это их же работа. Плитка отдельная, потому что отвечает на другой вопрос:
  // отчётность говорит «сколько продали», журнал — «как это легло в учёт».
  { key: "accounting", group: "household", module: "accounting", icon: "calculator", section: "reports", alsoSection: "tax", path: "accounting" },
  { key: "warehouses", group: "household", module: "goods", icon: "warehouse", section: "warehouses", path: "warehouses" },
  // Расписание занятий (слайс DI, ТЗ WPP 7). Группа «хозяйство» и место рядом со
  // складом не случайны: для занятия расписание и есть наличие — то же, чем склад
  // служит товару.
  { key: "classes", group: "household", module: "classes", icon: "cal", section: "classes", path: "classes", selfWork: true },
  // Абонементы (слайс DJ, ТЗ WPP 4). Своего раздела прав нет — работает `classes`:
  // абонемент на занятия это та же операционная работа, что расписание (правило BE о
  // правах, за которыми нет своих действий). Плитка отдельная, потому что это две разные
  // работы: одну открывают, чтобы поставить занятие, другую — чтобы выдать пропуск.
  { key: "passes", group: "household", module: "classes", icon: "ticket", section: "classes", path: "passes" },
  { key: "supply", group: "household", module: "goods", icon: "truck", section: "supply", path: "supply" },
  // Заявки о цене от покупателей (слайс ER, ТЗ WPP 19.1). Раздел прав — `pricing`: это
  // цена, а не переписка с покупателем (BQ), и своего раздела под торг не заводим
  // (правило BE). Группа «витрина» была бы неверна: торг — работа с ценой, как прайс.
  { key: "priceRequests", group: "household", module: "core", icon: "handshake", section: "pricing", path: "price-requests" },
  // Подтверждения экспертов (слайс FD, ТЗ WPP 5 и 6). Подписывает **владелец**
  // предприятия-эксперта: подпись — заявление от имени проверенного лица, а не
  // настройка раздела (как приём платежей CP и ключи API CL). Группа «хозяйство»:
  // проверка по просьбе — операционная работа, а не витрина.
  { key: "attestations", group: "household", module: "manufacturing", icon: "lab", section: "card", path: "attestations", ownerOnly: true, expertOnly: true },

  // Команда — дверь раздела `hiring` (слайс CH): кадровик выпускает приглашения, и
  // плитка нужна ему, а не только владельцу. Состав команды и роли внутри страницы
  // по-прежнему правит только владелец.
  { key: "team", group: "order", module: "core", icon: "people", section: "hiring", path: "team" },
  // Досье специалистов (слайс DF). Право `hiring` — то же, которым кадровик
  // зовёт людей в команду: ТЗ называет роль «компания-наниматель: знакомится со
  // специалистами, запрашивает доступ к досье, нанимает». Своего раздела прав не
  // заводим (правило BE).
  { key: "dossiers", group: "order", module: "core", icon: "diploma", section: "hiring", path: "dossiers" },
  // Поиск специалистов и предложения (слайс GG, ТЗ § «Поиск специалистов для
  // компаний»). То же право `hiring`: знакомиться, звать и нанимать — одна
  // работа одного человека, и второго раздела прав она не просит (правило BE).
  { key: "specialists", group: "order", module: "core", icon: "briefcase", section: "hiring", path: "specialists" },
  // Сотрудники и трудовые договоры (слайс HK, ТЗ «Приём на работу и увольнение по
  // договору»). Право `hiring` — то же, которым кадровик зовёт людей и смотрит досье:
  // подготовка договора это кадровая работа. Подписывает от имени предприятия и шлёт
  // уведомление об увольнении **только владелец** — договор это обязательство платить
  // (правило CN/EL, решение CP). Пятнадцатого раздела прав не заводим (правило BE).
  { key: "staff", group: "order", module: "core", icon: "badge", section: "hiring", path: "staff" },
  // Табель и начисления (слайс HL, ТЗ «Сотрудники и рабочее время»). Раздел прав
  // `reports`, а не `hiring`: ТЗ отдаёт табель бухгалтеру, а начисление это деньги, и
  // охранять его кадровым правом значило бы показать ставки тому, кому они не положены
  // (правило CN/EL). Модуль `hr` включается вместе с бухгалтерией — так в ТЗ.
  { key: "timesheet", group: "order", module: "hr", icon: "clock", section: "reports", path: "timesheet" },
  { key: "tasks", group: "order", module: "core", icon: "check", section: "tasks", path: "tasks", everyone: true },
  // Чат виден каждому члену и своего раздела прав не имеет: комната принадлежит
  // команде, а право, умеющее только замолчать человека, — управление, не доступ (BP).
  { key: "chat", group: "order", module: "core", icon: "chat", section: "card", path: "chat", everyone: true },
  // Автоматизация (слайс CO, ТЗ 6.7). Группа «порядок»: правило — это распорядок
  // работы, а не витрина. Исходящие оповещения внутри страницы видит только владелец.
  { key: "automation", group: "order", module: "core", icon: "gear", section: "automation", path: "automation" },
  // Политики паспорта (слайс ES, ТЗ WPP 19). Группа «порядок»: политика — распорядок
  // работы, как автоматизация CO, а не витрина. Только владельцу: политика ставит предел
  // носителю `pricing: EDIT`, и правь её он сам — поднял бы себе потолок (запрет AS).
  { key: "policies", group: "order", module: "manufacturing", icon: "ruler", section: "card", path: "policies", ownerOnly: true },
  { key: "journal", group: "order", module: "core", icon: "book", section: "card", path: "journal", ownerOnly: true },
];

export type NavGate = {
  permissions: TeamPermissions;
  isOwner: boolean;
  isExpert?: boolean;
  /**
   * Включённые модули компании (слайс GS). `undefined` — правило модулей не применяется
   * вовсе: так читают карту места, которым про модули знать незачем. Пустой список видов
   * деятельности превращается в «все модули» ещё в `enabledModules`, сюда он не доходит.
   */
  modules?: readonly ModuleKey[];
  /** Факты зависимостей модулей: одобренный KYB и прочее. */
  moduleFacts?: ModuleFacts;
  /**
   * Разделы, где у человека есть своя работа: назначенные занятия и прочее, что он
   * ведёт без права на раздел (слайс FI). Пусто — обычное правило прав.
   */
  selfWork?: readonly TeamSection[];
};

export function tileVisible(tile: CompanyTileDef, gate: NavGate): boolean {
  if (gate.modules && !gate.modules.includes(tile.module)) return false;
  if (tile.expertOnly && !gate.isExpert) return false;
  if (tile.ownerOnly) return gate.isOwner;
  if (tile.everyone) return true;
  if (can(gate.permissions, tile.section, "VIEW")) return true;
  if (tile.alsoSection && can(gate.permissions, tile.alsoSection, "VIEW")) return true;
  return Boolean(tile.selfWork && gate.selfWork?.includes(tile.section));
}

/**
 * Почему видимая плитка не работает: модуль включён, а его зависимость не выполнена
 * (слайс GS). `null` — работает.
 *
 * Гасим **со словами**, а не прячем: «модуля нет» и «нужен одобренный KYB» — разные вещи,
 * и второе человек ищет и не находит (дефект класса BG, правило BI об исчезнувшей кнопке).
 */
export function tileBlocker(tile: CompanyTileDef, gate: NavGate): string | null {
  if (!gate.modules) return null;
  return moduleBlocker(tile.module, gate.modules, gate.moduleFacts ?? {});
}

export function visibleTiles(group: CompanyGroupKey, gate: NavGate): CompanyTileDef[] {
  return COMPANY_TILES.filter((t) => t.group === group && tileVisible(t, gate));
}

/**
 * Группы, которые человеку видно. Группа без ни одной доступной плитки не
 * показывается вовсе — правило BE: «нет уровня — раздела в кабинете не видно».
 */
export function visibleGroups(gate: NavGate): CompanyGroupKey[] {
  return COMPANY_GROUPS.filter((g) => visibleTiles(g, gate).length > 0);
}

export function groupByKey(key: string): CompanyGroupKey | null {
  return (COMPANY_GROUPS as readonly string[]).includes(key) ? (key as CompanyGroupKey) : null;
}
