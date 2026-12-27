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

import type { LineIconName } from "@/lib/ui/line-icons";

/**
 * Контекст — «шапка», в которой человек сейчас работает (ТЗ универсального
 * профиля). Их два, и оба наши: клиент и специалист. Компании контекстом не
 * становятся — у предприятия уже есть свой кабинет со своими группами (BM), и
 * второе меню рядом с ним разошлось бы с первым (болезнь AU). Кнопка компании
 * в полосе ведёт прямо туда.
 */
export type CabinetContext = "client" | "pro";

/** Группы внутри контекста. Порядок здесь — порядок на экране. */
export const CABINET_GROUPS = ["me", "buy", "talk", "earn", "market", "work", "service"] as const;
export type CabinetGroup = (typeof CABINET_GROUPS)[number];

export type CabinetTileDef = {
  key: string;
  /** Путь внутри `/{locale}/cabinet/`. */
  path: string;
  /**
   * В каком контексте и в какой группе плитка стоит. Нет ключа контекста —
   * плитки там нет вовсе: «пусто» честнее, чем раздел, которому нечего показать.
   */
  at: Partial<Record<CabinetContext, CabinetGroup>>;
  /**
   * Знак на плитке — имя из закрытого набора линейных знаков
   * (`src/lib/ui/line-icons.ts`). Прежде это была строка-эмодзи, и повторов было
   * восемь: 🧾 стоял и у кассы, и у журнала, 🤝 — сразу у трёх разделов. ТЗ
   * просит «значок = один смысл, без повторов»; имя из набора делает повтор
   * видимым глазом и проверяемым тестом, а эмодзи рядом с линейными знаками
   * карточки читались как наклейки из другой программы (разбор CV).
   */
  icon: LineIconName;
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
  /**
   * Плитки нет вовсе, пока её счётчик ноль: раздел, которому нечего показать, зовёт
   * человека в пустоту (правило AA). Ставится только там, где пустота ничего не значит —
   * у клиентских компаний консультанта, а не у разделов, которые человек заводит сам.
   */
  hideWhenEmpty?: true;
  /**
   * Прячется у клиента, когда профессиональный профиль включён: ТЗ требует,
   * чтобы «Стать специалистом» стояло в меню, пока роль не активирована, а
   * после активации на его месте появлялся переключатель контекста.
   */
  hideInClientWhenPro?: true;
  /**
   * Основная плитка хаба клиента (ТЗ аналитика, этап 2: «около 8 плиток вместо
   * двадцати шести»). Остальные разделы не прячутся, а уезжают под раскрытие
   * «Все разделы» — дверь к ним остаётся, просто не на первом экране. Раздел с
   * записями (счётчик больше нуля) поднимается в основные сам: «Мои чеки» и
   * «Мои занятия» появляются после первой покупки или записи (прототип 24.12).
   */
  core?: true;
};

export type CabinetCounter =
  | "notifications"
  | "cases"
  | "companies"
  | "coins"
  | "exchanges"
  | "messages"
  | "subscriptions"
  | "alerts"
  | "receipts"
  | "proChats"
  | "support"
  | "orders"
  | "classes"
  | "passes"
  | "certificates"
  | "courses"
  | "minis"
  | "priceRequests"
  | "productInvites"
  | "offers"
  | "referrals"
  | "selfEmployedDocs"
  | "advisorClients";

export const CABINET_TILES: CabinetTileDef[] = [
  // Общий поток (слайс GH, ТЗ универсального профиля): одна лента на все
  // контексты, чтобы заказ специалисту не потерялся, пока человек в режиме
  // клиента. Стоит в обоих контекстах — поток общий по построению.
  {
    key: "notifications",
    core: true,
    at: { client: "me", pro: "work" },
    path: "notifications",
    icon: "bell",
    labelKey: "notifications.title",
    hintKey: "cabinet.hub.hint.notifications",
    counter: "notifications",
  },
  {
    key: "alerts",
    at: { client: "me" },
    path: "alerts",
    icon: "trend",
    labelKey: "cabinet.alerts.title",
    counter: "alerts",
  },
  // «Моя жизнь» (слайс JH): летопись из чеков, занятий, подарков и своих отметок.
  // В группе «Обо мне» — так в ТЗ; включается по желанию на самой странице.
  {
    key: "life",
    at: { client: "me" },
    path: "life",
    icon: "map",
    labelKey: "life.title",
    hintKey: "cabinet.hub.hint.life",
  },
  {
    key: "interests",
    at: { client: "me" },
    path: "interests",
    icon: "compass",
    labelKey: "cabinetInterests.title",
    hintKey: "cabinet.hub.hint.interests",
  },
  // Каталог специалистов (слайс DC). Первая дверь линии — «найти мастера»: до
  // неё в кабинете были только «стать мастером» и «разговоры», и владелец
  // сказал прямо — «нет иконки, через которую можно нанимать специалистов».
  // Ведёт наружу кабинета: каталог публичный, его читают и без входа.
  {
    key: "findPro",
    core: true,
    at: { client: "buy" },
    path: "pro",
    icon: "search",
    labelKey: "proDirectory.title",
    hintKey: "cabinet.hub.hint.findPro",
    external: true,
  },
  // Профиль специалиста (слайс DB) — второй слой учётной записи: включается по
  // желанию. Стоит рядом с интересами: это тоже «про меня», а не предмет, который
  // ведут.
  {
    key: "specialist",
    core: true,
    at: { client: "earn", pro: "work" },
    hideInClientWhenPro: true,
    path: "specialist",
    icon: "wrench",
    labelKey: "cabinetSpecialist.title",
    hintKey: "cabinet.hub.hint.specialist",
  },
  // Заказы услуг (слайс DE) стоят перед разговорами: заказ — предмет, который
  // ведут, а разговор идёт вокруг него.
  {
    key: "orders",
    at: { client: "buy", pro: "work" },
    path: "orders",
    icon: "list",
    labelKey: "serviceOrder.listTitle",
    hintKey: "cabinet.hub.hint.orders",
    counter: "orders",
  },
  // Предложения компаний (слайс GG, ТЗ § «Видимость для компаний»): обращение
  // чужого предприятия, которое человека ещё не наняло. Своя плитка, а не
  // карточки в «Моих компаниях» (DD): там приглашения тех, где он уже состоит.
  {
    key: "offers",
    at: { pro: "work" },
    path: "offers",
    icon: "briefcase",
    labelKey: "companyOffers.personTitle",
    hintKey: "cabinet.hub.hint.offers",
    counter: "offers",
  },
  // Личная бухгалтерия самозанятого (слайс HM, ТЗ «Бухгалтерия для самозанятых без
  // компании»): тот же модуль «Бухгалтерия», только владелец — физлицо. Знак тот же, что у
  // бухгалтерии предприятия: смысл один, а разные знаки у одного смысла сбивают с толку
  // (разбор GU о повторах между реестрами).
  {
    key: "selfEmployed",
    at: { pro: "work" },
    path: "self-employed",
    icon: "calculator",
    labelKey: "selfEmployed.title",
    hintKey: "cabinet.hub.hint.selfEmployed",
    counter: "selfEmployedDocs",
  },
  // Клиентские предприятия налогового консультанта (слайс HO, ТЗ: «в его кабинете —
  // список клиентских компаний со сроками отчётности»). Плитка стоит в **обоих**
  // контекстах: живой прогон показал, что у внешнего консультанта профиля специалиста
  // может не быть вовсе, а контекст «специалист» появляется только вместе с ним (GC) —
  // то есть плитку он бы не нашёл. Плитки нет, пока нет ни одного клиента: раздел,
  // которому нечего показать, честнее не показывать (правило AA); своё предприятие
  // клиентом себе не считается.
  {
    key: "advisorClients",
    at: { client: "earn", pro: "work" },
    path: "clients",
    icon: "clientFolder",
    labelKey: "advisorClients.title",
    hintKey: "cabinet.hub.hint.advisorClients",
    counter: "advisorClients",
    hideWhenEmpty: true,
  },
  // Закрытое досье (слайс DF, ТЗ § «уровни доверия», уровень 2). Своя плитка, а
  // не часть профиля специалиста: там живёт то, что видят все, а здесь — то,
  // чего не видит никто, пока человек сам не откроет.
  {
    key: "dossier",
    at: { pro: "work" },
    path: "dossier",
    icon: "diploma",
    labelKey: "dossier.title",
    hintKey: "cabinet.hub.hint.dossier",
  },
  // Мои рекомендации (слайс GI, ТЗ § «Рекомендации и реферальный кешбэк»): ссылки,
  // которые человек создал, и их состояние. Группа «Заработок» — это его заработок, а
  // не покупка; контекст только клиентский: рекомендовать вправе любой человек, роль
  // специалиста тут ни при чём.
  {
    key: "referrals",
    at: { client: "earn" },
    path: "referrals",
    icon: "gift",
    labelKey: "referrals.mine.title",
    hintKey: "cabinet.hub.hint.referrals",
    counter: "referrals",
  },
  // Личный приём платежей (слайс IA, короткая дорога макета «Две дороги»): кошелёк,
  // ссылка, QR и виджет для своей кассы — без предприятия и без верификации. Группа
  // «Заработок»: это деньги человека, а не его покупка. Контекст только клиентский —
  // принимать платежи вправе кто угодно, роль специалиста тут ни при чём.
  {
    key: "payments",
    at: { client: "earn" },
    path: "payments",
    icon: "card",
    labelKey: "personalPay.title",
    hintKey: "cabinet.hub.hint.payments",
  },
  // Мини-паспорта частного лица (слайс DN, ТЗ WPP раздел 20): объявление за 1–2
  // минуты из личного кабинета. Стоит рядом с профилем специалиста: это тоже «что я
  // предлагаю соседям», только вещью, а не работой.
  {
    key: "minis",
    at: { client: "earn" },
    path: "mini",
    icon: "basket",
    labelKey: "cabinetMini.title",
    hintKey: "cabinet.hub.hint.minis",
    counter: "minis",
  },
  {
    key: "proChats",
    at: { client: "talk", pro: "work" },
    path: "pro-chats",
    icon: "chat",
    labelKey: "proChats.title",
    counter: "proChats",
  },
  // Заявки о цене (слайс ER, ТЗ WPP 19.1): «цена договорная» и «по запросу» живут
  // торгом, и у него две стороны. Плитка покупателя стоит рядом с чеками: это та же
  // покупка, только до неё.
  {
    key: "priceRequests",
    at: { client: "buy" },
    path: "price-requests",
    icon: "handshake",
    labelKey: "priceRequests.title",
    hintKey: "cabinet.hub.hint.priceRequests",
    counter: "priceRequests",
  },
  // Приглашения в участники паспорта (слайс ED, ТЗ WPP 6): приглашение адресовано
  // человеку, а предприятие он называет сам, принимая. Плитка стоит перед
  // предприятиями: решение принимается до того, как он войдёт в их кабинет.
  {
    key: "productInvites",
    at: { client: "market" },
    path: "product-invites",
    icon: "passport",
    labelKey: "cabinetProductInvites.title",
    hintKey: "cabinet.hub.hint.productInvites",
    counter: "productInvites",
  },
  {
    key: "cases",
    path: "cases",
    icon: "inbox",
    labelKey: "cabinet.cases.title",
    counter: "cases",
    at: { client: "talk" },
  },
  {
    key: "companies",
    core: true,
    at: { client: "market" },
    path: "companies",
    icon: "building",
    labelKey: "cabinet.companies.title",
    counter: "companies",
  },
  {
    key: "coins",
    core: true,
    path: "coins",
    icon: "crypto",
    labelKey: "cabinet.coins.title",
    counter: "coins",
    at: { client: "market" },
  },
  {
    key: "exchanges",
    at: { client: "market" },
    path: "exchanges",
    icon: "scales",
    labelKey: "cabinet.exchanges.title",
    counter: "exchanges",
  },
  // Обращения в поддержку (слайс GY, ТЗ аналитика): дверь к нам. Стоит в «Общении»
  // обоих контекстов — писать нам вправе и покупатель, и специалист, а предприятие
  // пишет из того же личного кабинета (своего адресата у команды нет: отвечаем
  // человеку, а не организации).
  {
    key: "support",
    core: true,
    at: { client: "talk", pro: "work" },
    path: "support",
    icon: "lifebuoy",
    labelKey: "cabinetSupport.title",
    counter: "support",
  },
  {
    key: "messages",
    core: true,
    at: { client: "talk" },
    path: "messages",
    icon: "mail",
    labelKey: "customerMessages.myTitle",
    counter: "messages",
  },
  {
    key: "subscriptions",
    at: { client: "me" },
    path: "subscriptions",
    icon: "megaphone",
    labelKey: "promos.subscriptions.title",
    counter: "subscriptions",
  },
  // Записи на занятия (слайс DI): место занимается нажатием, билет показывают на
  // входе. Плитка рядом с чеками — это тоже про покупки, только услуги по расписанию.
  {
    key: "classes",
    at: { client: "buy" },
    path: "classes",
    icon: "cal",
    labelKey: "classes.myBookings.title",
    hintKey: "cabinet.hub.hint.classes",
    counter: "classes",
  },
  // Абонементы (слайс DJ): карточка с QR, которую показывают в зале. Плитка рядом с
  // записями на занятия — это та же линия, только оплаченная вперёд.
  {
    key: "passes",
    at: { client: "buy" },
    path: "passes",
    icon: "ticket",
    labelKey: "passes.mine.title",
    hintKey: "cabinet.hub.hint.passes",
    counter: "passes",
  },
  // Подарочные сертификаты (слайс IU): остаток и история списаний. Рядом с абонементами —
  // это тоже купленное вперёд, только деньгами, а не посещениями.
  {
    key: "certificates",
    at: { client: "buy" },
    path: "certificates",
    icon: "voucher",
    labelKey: "myCertificates.title",
    hintKey: "cabinet.hub.hint.certificates",
    counter: "certificates",
  },
  // Видеокурсы (слайс EC): доступ рождается из привязанного чека или руки продавца.
  // Плитка рядом с абонементами — это та же купленная услуга, только смотреть её можно
  // откуда угодно.
  {
    key: "courses",
    at: { client: "buy" },
    path: "courses",
    icon: "play",
    labelKey: "myCourses.title",
    hintKey: "cabinet.hub.hint.courses",
    counter: "courses",
  },
  // Чеки покупок (слайс CK): их привязывает сам покупатель, перейдя по ссылке
  // продавца. Плитка стоит рядом с кэшбэком — это про одни и те же покупки.
  {
    key: "receipts",
    at: { client: "buy" },
    path: "receipts",
    icon: "receipt",
    labelKey: "receipt.myTitle",
    hintKey: "cabinet.hub.hint.receipts",
    counter: "receipts",
  },
  {
    key: "loyalty",
    core: true,
    at: { client: "buy" },
    path: "loyalty",
    icon: "percent",
    labelKey: "loyalty.levels.title",
    hintKey: "cabinet.hub.hint.loyalty",
  },
  {
    key: "admin",
    core: true,
    at: { client: "service" },
    path: "admin",
    icon: "shield",
    labelKey: "cabinet.admin.title",
    hintKey: "cabinet.hub.hint.admin",
    staffOnly: true,
    external: true,
  },
  {
    key: "appearance",
    at: { client: "service" },
    path: "appearance",
    icon: "palette",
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

/**
 * Плитки одного контекста, разложенные по группам в порядке `CABINET_GROUPS`.
 *
 * Правило чистое и под тестом: его читает и хаб, и будущие экраны. Пустая
 * группа не возвращается вовсе — заголовок без единой плитки читался бы как
 * «тут пусто, но что-то должно быть» (правило AA о строках, которых нет).
 */
export function cabinetGroups(
  ctx: CabinetContext,
  opts: { isStaff: boolean; hasPro: boolean; counts?: Partial<Record<CabinetCounter, number>> },
): { group: CabinetGroup; tiles: CabinetTileDef[] }[] {
  const tiles = visibleCabinetTiles(opts.isStaff).filter((t) => {
    const group = t.at[ctx];
    if (!group) return false;
    if (ctx === "client" && t.hideInClientWhenPro && opts.hasPro) return false;
    // Счётчика не передали — плитку не прячем: «не знаем» и «пусто» разные вещи, и
    // молчаливое исчезновение раздела читалось бы как поломка (правило BG).
    if (t.hideWhenEmpty && t.counter && opts.counts && (opts.counts[t.counter] ?? 0) === 0) return false;
    return true;
  });
  return CABINET_GROUPS.map((group) => ({
    group,
    tiles: tiles.filter((t) => t.at[ctx] === group),
  })).filter((g) => g.tiles.length > 0);
}

/**
 * Какие контексты вообще есть у этого человека. Контекст специалиста
 * появляется только вместе с профилем: переключатель из одной кнопки ничего не
 * переключает (правило DY), и до включения на его месте стоит плитка
 * «Стать специалистом».
 */
export function cabinetContexts(hasPro: boolean): CabinetContext[] {
  return hasPro ? ["client", "pro"] : ["client"];
}

/** Разбор `?ctx=` из адреса: чужое значение — это «клиент», а не пустой экран. */
export function parseCabinetContext(raw: unknown, hasPro: boolean): CabinetContext {
  return raw === "pro" && hasPro ? "pro" : "client";
}

/** Полный путь строки перевода для подписи группы. */
export function cabinetGroupKey(group: CabinetGroup): string {
  return `cabinet.hub.group.${group}`;
}

/** Полный путь строки перевода для кнопки контекста. */
export function cabinetContextKey(ctx: CabinetContext): string {
  return `cabinet.hub.ctx.${ctx}`;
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
  offers: "offers",
  mini: "mini",
  mfa: "profile#security",
  notifications: "notifications",
};

/**
 * Разделение хаба клиента на основное и «Все разделы» (слайс IO). Правило чистое:
 * основная — помеченная `core` или раздел, где уже есть записи. Остальное остаётся
 * сгруппированным, как прежде, и рисуется под раскрытием.
 *
 * Счётчика нет — «не знаем», и раздел в основные не поднимаем: «записей ноль» и «не
 * считали» разные вещи, но для отбора на первый экран важна только уверенность.
 */
export function splitClientHub(
  groups: { group: CabinetGroup; tiles: CabinetTileDef[] }[],
  counts: Partial<Record<CabinetCounter, number>>,
): { primary: CabinetTileDef[]; rest: { group: CabinetGroup; tiles: CabinetTileDef[] }[] } {
  const isPrimary = (t: CabinetTileDef) =>
    Boolean(t.core) || Boolean(t.counter && (counts[t.counter] ?? 0) > 0);
  const primary = groups.flatMap((g) => g.tiles).filter(isPrimary);
  const rest = groups
    .map((g) => ({ group: g.group, tiles: g.tiles.filter((t) => !isPrimary(t)) }))
    .filter((g) => g.tiles.length > 0);
  return { primary, rest };
}
