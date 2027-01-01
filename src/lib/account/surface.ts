/**
 * Где у нас личные данные — реестр и граница (слайс FG, ТЗ 13А.4).
 *
 * Связей на `User` в схеме сто с лишним, и выгрузка «всего о человеке» без такого
 * перечня через три слайса станет неправдой: новая модель просто не попадёт в файл, и
 * узнать об этом будет негде. Поэтому у каждой модели со связью на `User` здесь стоит
 * решение — входит она в выгрузку или нет, и почему, — а тест сверяет реестр **со
 * схемой**: забытая модель падает на сборке.
 *
 * Судьбу при удалении реестр не повторяет: её задаёт сама схема (`onDelete`), и второй
 * список тех же решений разошёлся бы с первым (правило «у факта один автор»).
 */

/** Почему область не входит в выгрузку. */
export type SkipReason =
  /** Ключи и токены: хэш пароля, подписи билетов, коды восстановления. Это не
   *  сведения о человеке, а средства доступа — выдавать их файлом незачем. */
  | "secret"
  /** Авторство в хозяйственном журнале предприятия или платформы: сведения
   *  принадлежат предприятию (приход на склад, решение по заявке), человек в них —
   *  подпись. Свои действия он видит в журнале того предприятия. */
  | "journal"
  /** Служебная строка связи без собственных сведений (членство в счётчике
   *  прочитанного, строка-приглашение, отметка о доставке). */
  | "serviceRow"
  /** Чужие персональные данные: вторая сторона — человек, и его слова его. */
  | "otherParty";

export type SurfaceEntry = { included: true } | { included: false; why: SkipReason };

/**
 * Решение по каждой модели со связью на `User`.
 *
 * Правило отбора: выгружаем то, что человек **завёл о себе** (профиль, настройки,
 * закладки, объявления, отзывы, профиль специалиста) и то, что он **получил как
 * покупатель** (чеки, записи, абонементы, доступы, переписки). Авторство в чужих
 * хозяйственных журналах не выгружаем — там данные предприятия.
 */
export const PERSONAL_SURFACE: Record<string, SurfaceEntry> = {
  // Вход и сеансы
  Account: { included: true },
  Session: { included: true },
  LoginAttempt: { included: true },
  PasswordResetToken: { included: false, why: "secret" },
  StaffMfa: { included: false, why: "secret" },
  /// Ключи входа (LF): в файл идут имя и даты, открытый ключ и номер ключа — нет.
  Passkey: { included: true },
  PushSubscription: { included: true },

  // Хозяйственные расходы предприятия, где человек — подпись
  /// Задание на картинку товара (GL): расход предприятия, а не сведения о человеке.
  /// Свои действия он видит в журнале того же предприятия.
  ProductImageJob: { included: false, why: "journal" },

  // Личные предпочтения и закладки
  UserInterest: { included: true },
  Watchlist: { included: true },
  ExchangeWatchlist: { included: true },
  CardWatchlist: { included: true },
  CoinRating: { included: true },
  PriceAlert: { included: true },
  GeoAlert: { included: true },

  // Покупатель
  Sale: { included: true },
  /**
   * Заказ оплаты позиции (слайс FU). Выгружаем: это его покупка, её сумма и состояние
   * платежа. Строка при удалении **остаётся** без покупателя (`SetNull`) — у неё есть
   * вторая сторона и факт платежа у продавца, и стирать запись о деньгах по уходу
   * покупателя нельзя (дословно решение по чеку CK).
   */
  ShopOrder: { included: true },
  ClassBooking: { included: true },
  ClassWaitlist: { included: true },
  /// Заметка студии обо мне как ученике (слайс FL). Входит в выгрузку: приватных от
  /// самого человека данных о человеке не бывает — Art. 15 даёт ему право их получить,
  /// и преподавателю это сказано на экране, а не умолчано. Автор вырезан: чужая личность.
  ClassStudentNote: { included: true },
  /// Согласие показать студии телефон и почту (слайс GZ). Его даёт сам человек —
  /// выгружаем целиком и уносим каскадом: кому он открылся, это его данные.
  StudentContactShare: { included: true },
  /// Домашнее задание, заданное мне, и моя отметка «сделано» (слайс HS). Входит в
  /// выгрузку: это поручение **обо мне** и моё же слово о работе.
  ClassHomeworkTask: { included: true },
  /// Само задание принадлежит студии: у человека тут только авторство преподавателя,
  /// и оно снимается `SET NULL` — задание остаётся у получивших его учеников.
  ClassHomework: { included: false, why: "journal" },
  Pass: { included: true },
  /// Подарочный сертификат (слайс IU), добавленный в кабинет: остаток — его деньги у
  /// магазина. Владелец отвязывается `SET NULL`: сертификат остаётся долгом магазина.
  GiftCertificate: { included: true },
  /// Подарки билетов и абонементов (слайс HR). Входят в выгрузку: это передача владения, то
  /// есть факт о самом человеке — что он подарил и что ему подарили. Личность второй стороны
  /// в файле вырезана (приём `replyByUserId` в FJ).
  Gift: { included: true },
  PassVisit: { included: false, why: "journal" },
  CourseAccess: { included: true },
  ProductReview: { included: true },
  ProductQuestion: { included: true },
  ProductQuestionAnswer: { included: true },
  CompanyFollow: { included: true },
  /**
   * Общий поток уведомлений (слайс GH). Выгружаем: это всё, что платформа ему
   * говорила, и единственное место, где эта переписка сведена. Уходит каскадом
   * вместе с записью — адресат у неё один.
   */
  UserNotification: { included: true },
  PromoDelivery: { included: true },
  PromoClick: { included: false, why: "serviceRow" },
  CustomerThread: { included: true },
  CustomerMessage: { included: true },
  PriceRequest: { included: true },
  PriceRequestRound: { included: false, why: "otherParty" },

  // Частное объявление и профиль специалиста
  MiniPassport: { included: true },
  // Обращения в поддержку (слайс GY): человек написал это сам, и переписка по
  // обращению — его разговор с нами.
  SupportTicket: { included: true },
  // Заявка на возврат (слайс HN): он подал её сам, и его слова, причина и фото — его.
  // Строка **не удаляется** вместе с учётной записью: у неё есть вторая сторона и
  // решение продавца (дословно решение по чеку CK), поэтому покупатель отвязывается.
  ReturnRequest: { included: true },
  // Личная бухгалтерия самозанятого (слайс HM): его собственные бумаги и расходы — это
  // ровно то, что он завёл о себе. Документы и расходы подвешены за `SelfEmployedAccount`,
  // а не за `User`, поэтому в реестре стоит сама строка бухгалтерии.
  // Личный приём платежей (слайс IA): номер ссылки — его собственная настройка, и в
  // выгрузку он идёт. Одноразовый код в выгрузку **не** идёт: это средство доступа, а
  // не сведение о человеке (приём `ownerKey` в FU).
  PersonalPayLink: { included: true },
  PersonalPayCode: { included: false, why: "secret" },
  // Сопряжение кошелька по QR (слайс ID): строка живёт десять минут и несёт код, которым
  // подключают получателя денег. Это средство доступа, а не сведение о человеке, — в
  // выгрузку не идёт (тот же разбор, что у кода выше и у `ownerKey` в FU).
  WalletPairing: { included: false, why: "secret" },
  // Просьба о смене кошелька (слайс IZ): его заявление и его исход — в выгрузку. Уходит
  // каскадом вместе с записью: без человека просьба ничего не значит.
  PayoutChange: { included: true },
  SelfEmployedAccount: { included: true },
  SpecialistProfile: { included: true },
  /** Направления услуг (слайс GF): он завёл их о себе сам — выгружаем целиком. */
  SpecialistService: { included: true },
  // Публичная сторона человека: «о себе», резюме и уровни видимости — он сам
  // это и завёл.
  PersonProfile: { included: true },
  /** «Моя жизнь» (слайс JH): свои отметки и свой список скрытого — он завёл их сам. */
  LifeMark: { included: true },
  LifeHidden: { included: true },
  /** Ссылки поездок (слайс JL): его решение поделиться — в выгрузку без токена. */
  LifeTrip: { included: true },
  SpecialistDocument: { included: true },
  DossierAccess: { included: true },
  DossierView: { included: true },
  SpecialistThread: { included: true },
  SpecialistMessage: { included: true },
  /**
   * Предложение предприятия и разговор по нему (слайс GG). Выгружаем: это
   * обращённые к нему слова и его ответы. Уходит каскадом вместе с учётной
   * записью — второй стороной тут предприятие, а не человек, и держать за ним
   * кадровую переписку с исчезнувшим человеком нам нечем (прецедент нитки с
   * магазином `CustomerThread`).
   */
  CompanyOffer: { included: true },
  CompanyOfferMessage: { included: true },
  ServiceOrder: { included: true },
  /**
   * Реферальные рекомендации (слайс GI). Входят в выгрузку **обеим** сторонам: своя
   * ссылка — то, что человек завёл сам, чужая закреплённая — то, что ему обещали. У
   * рекомендателя строка уходит каскадом, у закреплённого покупателя отвязывается
   * (`SetNull`): у неё есть вторая сторона, и стирать обещание по уходу покупателя
   * нельзя (дословно решение по чеку CK).
   */
  ReferralLink: { included: true },

  // Заявки и жалобы, которые подал он сам
  CoinRequest: { included: true },
  CoinCardClaim: { included: true },
  ProductClaim: { included: true },
  ProductReport: { included: true },
  PointReport: { included: true },
  MediaClaim: { included: true },
  RegisteredExchange: { included: true },
  FintechCompany: { included: true },
  ComplianceCase: { included: true },
  CaseMessage: { included: true },

  // Команды и права
  CompanyMember: { included: true },
  CompanyMemberInvite: { included: true },
  CompanyInvite: { included: false, why: "serviceRow" },
  StaffMember: { included: true },
  StaffGrant: { included: true },
  StaffInvite: { included: false, why: "serviceRow" },
  CoinCardMember: { included: true },
  CoinCardInvite: { included: false, why: "serviceRow" },
  ProductMember: { included: false, why: "serviceRow" },
  ProductMemberInvite: { included: true },
  DomainClaimInvite: { included: false, why: "serviceRow" },
  SupplyResponsible: { included: false, why: "serviceRow" },
  CompanyChatRead: { included: false, why: "serviceRow" },
  CompanyDeletionApproval: { included: false, why: "journal" },
  CompanyDeletionRequest: { included: false, why: "journal" },
  ProductBlockApprover: { included: false, why: "serviceRow" },
  AdminNotification: { included: false, why: "serviceRow" },
  CaseTimeEntry: { included: false, why: "journal" },

  // Авторство в журналах предприятий и платформы
  AdminAuditLog: { included: false, why: "journal" },
  CompanyActionLog: { included: false, why: "journal" },
  CompanyEvent: { included: false, why: "journal" },
  CompanyChatMessage: { included: false, why: "journal" },
  CompanyTask: { included: false, why: "journal" },
  CompanyTaskComment: { included: false, why: "journal" },
  CompanyAd: { included: false, why: "journal" },
  // Версия правил продажи (слайс HC): человек в ней — только тот, кто нажал
  // «опубликовать». Документ принадлежит предприятию и переживает уход
  // сотрудника (`SetNull`), а в выгрузку не идёт: это не сведения о человеке.
  CompanyTerms: { included: false, why: "journal" },
  /**
   * Закрытый месяц бухгалтерии (слайс HO): человек в нём — тот, кто закрыл или открыл
   * период. Документ принадлежит предприятию и переживает уход консультанта (`SetNull`),
   * а в выгрузку не идёт: это не сведения о человеке, а состояние чужих книг.
   */
  AccountingPeriodClose: { included: false, why: "journal" },
  /**
   * Трудовой договор (слайс HK): выгружаем — это документ **о нём самом**: должность,
   * ставка, график и даты. Строка уходит каскадом вместе с записью, а живой договор
   * удаление и вовсе **держит** (препятствие `live_employment`): у него вторая сторона, и
   * уйти посреди обязательств со сроком предупреждения нельзя (то же правило, что у
   * незакрытого заказа услуги).
   */
  EmploymentContract: { included: true },
  /** Заявление об увольнении: его слова и его причина — выгружаем. */
  EmploymentTermination: { included: true },
  /**
   * Отметка рабочего времени (слайс HL): выгружаем — это **его** отработанные часы, и
   * Art. 15 даёт ему право их получить (дословно решение FL о заметке об ученике). Строка
   * уходит каскадом вместе с записью человека; автор отметки — `SetNull`, журнал обязан
   * пережить уход кадровика.
   */
  WorkEntry: { included: true },
  CompanyDocument: { included: false, why: "journal" },
  CompanyRevision: { included: false, why: "journal" },
  CompanyPoint: { included: false, why: "journal" },
  CompanyRule: { included: false, why: "journal" },
  CompanyWebhook: { included: false, why: "journal" },
  CompanyDealer: { included: false, why: "journal" },
  CompanyCryptoAddress: { included: false, why: "journal" },
  CompanyCryptoOperation: { included: false, why: "journal" },
  CompanyPayLink: { included: false, why: "journal" },
  CompanyPayLinkPending: { included: false, why: "journal" },
  CompanyPayLinkChange: { included: false, why: "journal" },
  CompanyPayLinkCode: { included: false, why: "secret" },
  MerchantApiKey: { included: false, why: "secret" },
  StockMovement: { included: false, why: "journal" },
  StockWriteOff: { included: false, why: "journal" },
  RubricProposal: { included: false, why: "journal" },
  RubricProposalSupport: { included: false, why: "journal" },
  ProductLot: { included: false, why: "journal" },
  ProductEdit: { included: false, why: "journal" },
  ProductNote: { included: false, why: "journal" },
  ProductAudio: { included: false, why: "journal" },
  ProductAiCheck: { included: false, why: "journal" },
  ProductImport: { included: false, why: "journal" },
  ProductRevision: { included: false, why: "journal" },
  ProductRecall: { included: false, why: "journal" },
  ProductRecallCheck: { included: false, why: "journal" },
  ProductAttestation: { included: false, why: "journal" },
  ProductBlockChange: { included: false, why: "journal" },
  ProductBlockVersion: { included: false, why: "journal" },
  OfferPromo: { included: false, why: "journal" },
  PromoSend: { included: false, why: "journal" },
  SellerAccessRequest: { included: false, why: "journal" },
  WholesalePrice: { included: false, why: "journal" },
  SupplyOrder: { included: false, why: "journal" },
  SupplyOrderMessage: { included: false, why: "journal" },
  ClassSlot: { included: false, why: "journal" },
  Company: { included: false, why: "journal" },
  Coin: { included: false, why: "journal" },
  CoinCard: { included: false, why: "journal" },
  CoinCardRevision: { included: false, why: "journal" },
  CountryProfile: { included: false, why: "journal" },
  // Кто правил правила программы — журнал решений платформы, а не сведения о человеке.
  LoyaltyProgram: { included: false, why: "journal" },
  DomainClaim: { included: false, why: "journal" },
  DomainClaimEmail: { included: false, why: "journal" },
  MediaAsset: { included: false, why: "journal" },
  CaseEvent: { included: false, why: "journal" },
  CaseCheck: { included: false, why: "journal" },
  CaseDocument: { included: false, why: "journal" },
};
