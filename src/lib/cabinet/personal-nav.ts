/**
 * Карта личного кабинета: профиль в шапке, всё остальное — плитками.
 *
 * Карта одна и чистая: по ней рисуются плитки хаба, по ней же страница «Вид
 * разделов» строит палитру, и ею же сверяется полнота в тесте (у каждой плитки
 * есть подпись в переводах и своя страница на диске). Своя копия такого списка
 * в проекте уже однажды отставала — список локалей, уборка AU.
 *
 * Порядок — порядок пользовательского пути: сперва то, что настраивают
 * (оповещения, интересы), потом то, что ведут (заявки, предприятия, карточки,
 * биржи), потом разговор и деньги, и в конце служебное.
 *
 * Своих плиток у настроек и второго фактора нет с слайса BT: язык, валюта, тема,
 * пароль, фактор и чужие сеансы живут в профиле — это всё «я», а не шесть
 * разных предметов. Прежние адреса отвечают 30x на профиль с якорем.
 */

export type CabinetTileDef = {
  key: string;
  /** Путь внутри `/{locale}/cabinet/`. */
  path: string;
  /** Знак на плитке. Один символ: растр и svg чужого хоста тут не нужны. */
  icon: string;
  /** Полный путь строки в переводах — подпись плитки и заголовок раздела. */
  labelKey: string;
  /** Подпись помельче под названием. */
  hintKey?: string;
  /** Раздел считает свои записи: число на плитке. */
  counter?: CabinetCounter;
  /** Только сотруднику платформы. */
  staffOnly?: true;
  /** Ведёт наружу кабинета (админка) — тогда `path` это готовый адрес. */
  external?: true;
};

export type CabinetCounter =
  | "cases"
  | "companies"
  | "coins"
  | "exchanges"
  | "messages"
  | "subscriptions"
  | "alerts"
  | "receipts"
  | "proChats"
  | "orders"
  | "classes"
  | "passes"
  | "courses"
  | "minis"
  | "priceRequests"
  | "productInvites";

export const CABINET_TILES: CabinetTileDef[] = [
  {
    key: "alerts",
    path: "alerts",
    icon: "🔔",
    labelKey: "cabinet.alerts.title",
    counter: "alerts",
  },
  {
    key: "interests",
    path: "interests",
    icon: "🧭",
    labelKey: "cabinetInterests.title",
    hintKey: "cabinet.hub.hint.interests",
  },
  // Каталог специалистов (слайс DC). Первая дверь линии — «найти мастера»: до
  // неё в кабинете были только «стать мастером» и «разговоры», и владелец
  // сказал прямо — «нет иконки, через которую можно нанимать специалистов».
  // Ведёт наружу кабинета: каталог публичный, его читают и без входа.
  {
    key: "findPro",
    path: "pro",
    icon: "🔎",
    labelKey: "proDirectory.title",
    hintKey: "cabinet.hub.hint.findPro",
    external: true,
  },
  // Профиль специалиста (слайс DB) — второй слой учётной записи: включается по
  // желанию. Стоит рядом с интересами: это тоже «про меня», а не предмет, который
  // ведут.
  {
    key: "specialist",
    path: "specialist",
    icon: "🧰",
    labelKey: "cabinetSpecialist.title",
    hintKey: "cabinet.hub.hint.specialist",
  },
  // Заказы услуг (слайс DE) стоят перед разговорами: заказ — предмет, который
  // ведут, а разговор идёт вокруг него.
  {
    key: "orders",
    path: "orders",
    icon: "📋",
    labelKey: "serviceOrder.listTitle",
    hintKey: "cabinet.hub.hint.orders",
    counter: "orders",
  },
  // Закрытое досье (слайс DF, ТЗ § «уровни доверия», уровень 2). Своя плитка, а
  // не часть профиля специалиста: там живёт то, что видят все, а здесь — то,
  // чего не видит никто, пока человек сам не откроет.
  {
    key: "dossier",
    path: "dossier",
    icon: "🎓",
    labelKey: "dossier.title",
    hintKey: "cabinet.hub.hint.dossier",
  },
  // Мини-паспорта частного лица (слайс DN, ТЗ WPP раздел 20): объявление за 1–2
  // минуты из личного кабинета. Стоит рядом с профилем специалиста: это тоже «что я
  // предлагаю соседям», только вещью, а не работой.
  {
    key: "minis",
    path: "mini",
    icon: "🥕",
    labelKey: "cabinetMini.title",
    hintKey: "cabinet.hub.hint.minis",
    counter: "minis",
  },
  {
    key: "proChats",
    path: "pro-chats",
    icon: "🛠",
    labelKey: "proChats.title",
    counter: "proChats",
  },
  // Заявки о цене (слайс ER, ТЗ WPP 19.1): «цена договорная» и «по запросу» живут
  // торгом, и у него две стороны. Плитка покупателя стоит рядом с чеками: это та же
  // покупка, только до неё.
  {
    key: "priceRequests",
    path: "price-requests",
    icon: "🤝",
    labelKey: "priceRequests.title",
    hintKey: "cabinet.hub.hint.priceRequests",
    counter: "priceRequests",
  },
  // Приглашения в участники паспорта (слайс ED, ТЗ WPP 6): приглашение адресовано
  // человеку, а предприятие он называет сам, принимая. Плитка стоит перед
  // предприятиями: решение принимается до того, как он войдёт в их кабинет.
  {
    key: "productInvites",
    path: "product-invites",
    icon: "🤝",
    labelKey: "cabinetProductInvites.title",
    hintKey: "cabinet.hub.hint.productInvites",
    counter: "productInvites",
  },
  { key: "cases", path: "cases", icon: "📨", labelKey: "cabinet.cases.title", counter: "cases" },
  {
    key: "companies",
    path: "companies",
    icon: "🏢",
    labelKey: "cabinet.companies.title",
    counter: "companies",
  },
  { key: "coins", path: "coins", icon: "🪙", labelKey: "cabinet.coins.title", counter: "coins" },
  {
    key: "exchanges",
    path: "exchanges",
    icon: "🏦",
    labelKey: "cabinet.exchanges.title",
    counter: "exchanges",
  },
  {
    key: "messages",
    path: "messages",
    icon: "✉️",
    labelKey: "customerMessages.myTitle",
    counter: "messages",
  },
  {
    key: "subscriptions",
    path: "subscriptions",
    icon: "📣",
    labelKey: "promos.subscriptions.title",
    counter: "subscriptions",
  },
  // Записи на занятия (слайс DI): место занимается нажатием, билет показывают на
  // входе. Плитка рядом с чеками — это тоже про покупки, только услуги по расписанию.
  {
    key: "classes",
    path: "classes",
    icon: "📅",
    labelKey: "classes.myBookings.title",
    hintKey: "cabinet.hub.hint.classes",
    counter: "classes",
  },
  // Абонементы (слайс DJ): карточка с QR, которую показывают в зале. Плитка рядом с
  // записями на занятия — это та же линия, только оплаченная вперёд.
  {
    key: "passes",
    path: "passes",
    icon: "🎟",
    labelKey: "passes.mine.title",
    hintKey: "cabinet.hub.hint.passes",
    counter: "passes",
  },
  // Видеокурсы (слайс EC): доступ рождается из привязанного чека или руки продавца.
  // Плитка рядом с абонементами — это та же купленная услуга, только смотреть её можно
  // откуда угодно.
  {
    key: "courses",
    path: "courses",
    icon: "▶",
    labelKey: "myCourses.title",
    hintKey: "cabinet.hub.hint.courses",
    counter: "courses",
  },
  // Чеки покупок (слайс CK): их привязывает сам покупатель, перейдя по ссылке
  // продавца. Плитка стоит рядом с кэшбэком — это про одни и те же покупки.
  {
    key: "receipts",
    path: "receipts",
    icon: "🧾",
    labelKey: "receipt.myTitle",
    hintKey: "cabinet.hub.hint.receipts",
    counter: "receipts",
  },
  {
    key: "loyalty",
    path: "loyalty",
    icon: "🎁",
    labelKey: "loyalty.levels.title",
    hintKey: "cabinet.hub.hint.loyalty",
  },
  {
    key: "admin",
    path: "admin/queues",
    icon: "🛡️",
    labelKey: "cabinet.admin.title",
    hintKey: "cabinet.hub.hint.admin",
    staffOnly: true,
    external: true,
  },
  {
    key: "appearance",
    path: "appearance",
    icon: "🎨",
    labelKey: "cabinet.appearance.title",
    hintKey: "cabinet.hub.hint.appearance",
  },
];

/** Ключ цвета. Приставка обязательна: у админки свои `companies` и `coins`. */
export function cabinetColorKey(key: string): string {
  return `cab:${key}`;
}

export const CABINET_COLOR_KEYS = CABINET_TILES.map((t) => cabinetColorKey(t.key));

export function visibleCabinetTiles(isStaff: boolean): CabinetTileDef[] {
  return CABINET_TILES.filter((t) => !t.staffOnly || isStaff);
}

export function cabinetTileByPath(path: string): CabinetTileDef | null {
  return CABINET_TILES.find((t) => !t.external && t.path === path) ?? null;
}

/**
 * Старые якоря (`/cabinet#settings`) разбросаны по письмам и чужим закладкам.
 * Сервер хеша не видит — перевод делает браузер встроенным разбором на хабе.
 *
 * Значение — путь, и у переехавшего раздела со своим якорем внутри профиля:
 * `#mfa` ведёт не в начало профиля, а в «Безопасность» (слайс BT).
 */
export const CABINET_HASH_ALIASES: Record<string, string> = {
  profile: "profile",
  settings: "profile#settings",
  alerts: "alerts",
  cases: "cases",
  companies: "companies",
  coins: "coins",
  exchanges: "exchanges",
  loyalty: "loyalty",
  subscriptions: "subscriptions",
  interests: "interests",
  specialist: "specialist",
  dossier: "dossier",
  mini: "mini",
  mfa: "profile#security",
};
