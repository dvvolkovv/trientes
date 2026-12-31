/**
 * Журнал действий предприятия (ТЗ 6.6: «кто, что и когда изменил»). Только вставка.
 *
 * Журнал не заменяет историю правок паспорта (`ProductEdit`, BB) и движения остатков
 * (`StockMovement`, BC): там лежат различия и количества, тут одна строка «кто, что и
 * когда». Сбой записи журнала работу не роняет — действие человека дороже строки
 * журнала (прецедент AN: `ensureCase` ловит и пишет в лог).
 */
import { prisma } from "@/lib/prisma";

/**
 * Коды журнала — **реестр**, а не только тип: подпись каждому требует тест границы
 * (`tests/merchant-labels.test.ts`), и своя копия списка в тесте уже однажды отстала —
 * новый код слайса EA вышел бы на экран кодом (болезнь «TASK_CREATED кодом» из BF и
 * «своей копии списка локалей» из AU).
 */
export const COMPANY_ACTIONS = [
  "PROFILE_SAVED",
  // Виды деятельности и модули кабинета (слайс GS).
  "COMPANY_ACTIVITIES_SET",
  "COMPANY_MODULE_SET",
  // Фирменный QR предприятия (слайс HD).
  "COMPANY_QR_SET",
  "COMPANY_QR_CLEARED",
  // Правила продажи и версии документа (слайс HC).
  "SALE_TERMS_SAVED",
  "SALE_TERMS_PUBLISHED",
  // Свои группы витрины магазина (слайс JT).
  "SHOP_GROUP_SAVED",
  "SHOP_GROUP_DELETED",
  // Режим работы предприятия: «только реклама» или «реклама и продажи» (слайс GT).
  "COMPANY_MODE_SET",
  "PROFILE_CHANGES_SUBMITTED",
  "POINT_SUBMITTED",
  "POINT_UPDATED",
  "POINT_CLAIMED",
  "PRODUCT_CREATED",
  "PRODUCT_PUBLISHED",
  "PRODUCT_UPDATED",
  "PRODUCT_EDIT_REVERTED",
  "PRODUCT_CLAIM_SUBMITTED",
  // Слайс FC: владение паспортом получено по доказанному домену бренда.
  "PRODUCT_OWNERSHIP_TAKEN",
  "PRODUCT_REVISION_DECIDED",
  "PRODUCT_REVISION_WITHDRAWN",
  "PRODUCT_VOICED",
  // Слайс GL: картинка товара сделана ИИ и сохранена в паспорт. Две строки, потому что
  // это два разных факта: платный вызов и попадание кадра на витрину.
  "PRODUCT_IMAGE_GENERATED",
  "PRODUCT_IMAGE_SAVED",
  // Слайс DQ: ИИ-проверка паспорта. По этой строке считается суточный предел — своей
  // таблицы под счётчик не заводим (решение BZ).
  "PRODUCT_AI_CHECKED",
  // Слайс DT: варианты модели (ТЗ 12.1).
  "PRODUCT_VARIANT_ADDED",
  "PRODUCT_VARIANT_UPDATED",
  // Слайс DV: жизненный цикл паспорта и отзыв партии (ТЗ 12.3). Снятие с производства
  // предложений не гасит, отзыв — гасит: он единственный про опасность.
  "PRODUCT_DISCONTINUED",
  "PRODUCT_DISCONTINUE_CLEARED",
  "PRODUCT_REPLACED",
  "PRODUCT_REPLACEMENT_CLEARED",
  "PRODUCT_RECALL_DECLARED",
  "PRODUCT_RECALL_LIFTED",
  "PRODUCT_RECALL_CHECKED",
  "PRODUCT_AUDIO_SET",
  "PRODUCT_AUDIO_REMOVED",
  // Слайс ED: участники паспорта (ТЗ 6 и 6.1). Участник — предприятие, приглашение
  // адресовано человеку по имени входа, принимает он от имени своего предприятия.
  "PRODUCT_MEMBER_INVITED",
  "PRODUCT_MEMBER_JOINED",
  "PRODUCT_MEMBER_BLOCKS",
  "PRODUCT_MEMBER_REVOKED",
  "PRODUCT_MEMBER_LEFT",
  "BLOCK_APPROVER_SET",
  "BLOCK_APPROVER_REVOKED",
  "BLOCK_CHANGE_QUEUED",
  "BLOCK_CHANGE_APPROVED",
  "BLOCK_CHANGE_RETURNED",
  "BLOCK_CHANGE_WITHDRAWN",
  "BLOCK_VERSION_LOCKED",
  "BLOCK_VERSIONS_EXPORTED",
  // Слайс EQ: оптовый прайс производителя и согласование особой цены (ТЗ WPP 18).
  "WHOLESALE_PRICE_SET",
  "WHOLESALE_PRICE_REMOVED",
  "WHOLESALE_RRP_SET",
  "PRICE_REQUEST_OPENED",
  "PRICE_REQUEST_ROUND",
  "PRICE_REQUEST_ACCEPTED",
  "PRICE_REQUEST_REJECTED",
  "PRICE_REQUEST_WITHDRAWN",
  "OFFER_SAVED",
  "OFFER_STATUS_SET",
  "OFFER_DELETED",
  // Слайс EU: акция продавца по своему предложению (ТЗ WPP 25). Строка остаётся и после
  // окончания — по ней читается, что и почему уценялось (ТЗ 25.3).
  "OFFER_SALE_STARTED",
  "OFFER_SALE_STOPPED",
  // Слайс ES: шаблоны политик паспорта (ТЗ WPP 19.2–19.3). Правка настроек поднимает
  // версию, а прежние настройки ложатся в `meta` этой же строки: журнал неизменяем и уже
  // есть, своей таблицы версий не заводим (приём AQ).
  "POLICY_TEMPLATE_SAVED",
  "POLICY_TEMPLATE_ARCHIVED",
  "POLICY_TEMPLATE_RESTORED",
  "CASHBACK_BASE_SET",
  "CASHBACK_CATEGORY_SET",
  "WAREHOUSE_CREATED",
  "WAREHOUSE_RENAMED",
  "WAREHOUSE_ARCHIVED",
  "WAREHOUSE_RESTORED",
  "MOVEMENT_RECORDED",
  "MOVEMENT_RECEIVED",
  "MOVEMENT_CANCELLED",
  // Слайс JQ: акт списания — составлен, утверждён, отклонён (товар вернулся).
  "WRITE_OFF_CREATED",
  "WRITE_OFF_APPROVED",
  "WRITE_OFF_REJECTED",
  "MEMBER_ADDED",
  "MEMBER_ROLE_SET",
  "MEMBER_POINTS_SET",
  "MEMBER_REMOVED",
  // Слайс DD: приглашение по имени входа ждёт согласия человека, и право
  // «работать от имени компании» включается отдельно от роли.
  "MEMBER_INVITED",
  "MEMBER_INVITE_REVOKED",
  "MEMBER_INVITE_ACCEPTED",
  "MEMBER_INVITE_DECLINED",
  "MEMBER_LEFT",
  "MEMBER_ACTS_FOR_COMPANY_ON",
  "MEMBER_ACTS_FOR_COMPANY_OFF",
  "TEAM_ROLE_SAVED",
  "TEAM_ROLE_DELETED",
  "INVITE_CREATED",
  "INVITE_REVOKED",
  "INVITE_ACCEPTED",
  "TASK_CREATED",
  "TASK_UPDATED",
  "TASK_STATUS_SET",
  "TASK_CANCELLED",
  "TASK_COMMENTED",
  "PROMO_CREATED",
  "PROMO_UPDATED",
  "PROMO_ARCHIVED",
  "PROMO_SENT",
  "PROMO_RESTORED",
  // Слайс BY: рекламный материал баннера карточки.
  "AD_CREATED",
  "AD_UPDATED",
  "AD_PUBLISHED",
  "AD_ARCHIVED",
  // Слайс BZ: озвучка материала нашим синтезом — платный вызов наружу, и по журналу
  // же считается суточный потолок: своей таблицы под один счётчик не заводим.
  "AD_VOICED",
  // Слайс CC: материал публикует модератор. `AD_PUBLISHED` остаётся — журнал
  // неизменяем, и прежняя строка обязана остаться читаемой.
  "AD_SUBMITTED",
  "AD_WITHDRAWN",
  "AD_CHANGES_SUBMITTED",
  "AD_APPROVED",
  "AD_REJECTED",
  // Слайс CF: удаление материала. Строка журнала переживает сам материал — «что
  // обещали» остаётся читаемым, исчезает только показ.
  "AD_DELETED",
  "SUPPLIER_SAVED",
  "SUPPLIER_ARCHIVED",
  "SUPPLIER_RESTORED",
  "ORDER_CREATED",
  "ORDER_SENT",
  "ORDER_CONFIRMED",
  "ORDER_DECLINED",
  "ORDER_SHIPPED",
  "ORDER_RECEIVED",
  "ORDER_CLOSED",
  "ORDER_CANCELLED",
  "ORDER_DOC_ADDED",
  "REORDER_RULE_SAVED",
  "REORDER_RULE_DELETED",
  // Заявка на закупку (слайс EV, ТЗ WPP 15.5): ответственный товаровед, лимит суммы и
  // утверждение владельцем. «Кто сформировал, кто изменил, кто утвердил» — требование
  // самого ТЗ, и отвечает на него этот журнал.
  "SUPPLY_RESPONSIBLE_SET",
  "SUPPLY_RESPONSIBLE_REMOVED",
  "SUPPLY_LIMIT_SET",
  "ORDER_APPROVAL_REQUESTED",
  "ORDER_APPROVED",
  "ORDER_APPROVAL_DECLINED",
  "ORDER_SUGGESTION_APPLIED",
  // Слайс EW (ТЗ WPP 15.5 п. 4): паспорт как канал закупки — заявка производителю,
  // его предложение по позициям и переписка по заказу.
  "ORDER_FROM_PASSPORT",
  "ORDER_CHANGES_PROPOSED",
  "ORDER_CHANGES_ACCEPTED",
  "ORDER_MESSAGE_SENT",
  // Отзыв **чужого** сообщения в общем чате (BP). Своё человек убирает молча: журнал
  // про управление, а не про разговор.
  "CHAT_MESSAGE_DELETED",
  "CUSTOMER_REPLIED",
  "CUSTOMER_BLOCKED",
  "CUSTOMER_UNBLOCKED",
  "CUSTOMER_MESSAGE_DELETED",
  // Слайс BU: публичные документы и настройка публичности карточки.
  "DOCUMENT_ADDED",
  // Слайс BV: правка названия, рубрики и ссылки документа.
  "DOCUMENT_UPDATED",
  "DOCUMENT_PUBLISHED",
  "DOCUMENT_UNPUBLISHED",
  "DOCUMENT_DELETED",
  "PUBLIC_FIELDS_SET",
  "TAX_REGIME_SET",
  // Слайс CK: касса. Чек неизменяем, поэтому «правки» среди кодов нет — только запись
  // и отмена со встречным движением.
  "SALE_RECORDED",
  "SALE_CANCELLED",
  "RETURN_ANSWERED",
  "RETURN_ACCEPTED",
  "RETURN_DISPUTE_SETTLED",
  /** Оплата записи на занятие наличными (слайс FZ): след того, кто взял деньги. */
  "CLASS_CASH_TAKEN",
  // Слайс CL: отчётность. Выгрузка — вынос данных за пределы платформы, и журнал
  // отвечает на вопрос «кто и когда унёс»; ключ API — выдача доступа мимо кабинета.
  // Слайс CO: автоматизация. Сами срабатывания правил в журнал **не пишутся** — журнал
  // про «кто, что изменил», а правило срабатывает сотнями раз в сутки и вытеснило бы из
  // него людей; срабатывания видны своей строкой у правила.
  "RULE_SAVED",
  "RULE_TOGGLED",
  "RULE_DELETED",
  // Слайс DI: расписание занятий — слоты, отмена и отметка прихода.
  "CLASS_SLOTS_CREATED",
  "CLASS_SLOT_CANCELLED",
  /// Снятие занятий за период — исключения серии (слайс EA).
  "CLASS_SLOTS_CANCELLED",
  /// Предел сеансов подряд одной записью (слайс JM).
  "SESSION_SPAN_SET",
  "CLASS_ATTENDANCE_MARKED",
  /// Слайс FL: приватная заметка студии об ученике. В журнале только «кто и когда» —
  /// самого текста тут нет: журнал про изменения, а не про сведения о человеке.
  "CLASS_PRAISE_SET",
  "CLASS_PRAISE_CLEARED",
  "CLASS_STUDENT_NOTE_SET",
  "CLASS_STUDENT_NOTE_CLEARED",
  /// Слайс GZ: работа с группой пачкой. Рассылка и напоминание — обращения к людям от
  /// имени студии, и «кто и когда» по ним читается тут; просьба о контактах — доступ к
  /// персональным данным, и её след тем более нужен.
  "CLASS_GROUP_MESSAGE",
  /// Домашнее задание после занятия (слайс HS).
  "CLASS_HOMEWORK_SENT",
  "CLASS_GROUP_REMINDED",
  "CLASS_CONTACTS_REQUESTED",
  "WEBHOOK_CREATED",
  "WEBHOOK_TOGGLED",
  "WEBHOOK_DELETED",
  "REPORT_EXPORTED",
  "API_KEY_CREATED",
  "API_KEY_REVOKED",
  // Слайс CR: криптоучёт. Записи книги — не «кто что изменил», а факты о монете, и
  // живут они своей строкой; в журнал идут только заведение адреса (им отмечается,
  // куда предприятие ждёт деньги), запись операции и выгрузка книги наружу.
  "CRYPTO_ADDRESS_ADDED",
  "CRYPTO_ADDRESS_ARCHIVED",
  "CRYPTO_OP_RECORDED",
  "CRYPTO_OP_DELETED",
  "CRYPTO_EXPORTED",
  // Слайс HJ: бухгалтерия. Проводки — производная от фактов, и своих записей у них нет;
  // в журнал идут валюта учёта (утверждение о фирме) и выгрузка журнала наружу — то же
  // правило, что у выгрузки отчётности и книги криптоучёта выше.
  "ACCOUNTING_CURRENCY_SET",
  "ACCOUNTING_EXPORTED",
  // Слайс HO: закрытие месяца налоговым консультантом и открытие обратно с причиной.
  // Закрытие запрещает менять факты периода, то есть это изменение состояния фирмы, а не
  // чтение — и место ему в журнале рядом с валютой учёта.
  "ACCOUNTING_PERIOD_CLOSED",
  "ACCOUNTING_PERIOD_REOPENED",
  // Слайс JZ: реквизиты выгрузки в DATEV — утверждение о фирме у консультанта, как валюта
  // учёта; сама выгрузка пишется тем же `ACCOUNTING_EXPORTED` с форматом в `meta`.
  "DATEV_SETTINGS_SET",
  // Слайс KA: соответствие счетов для Xero и QuickBooks — то же утверждение о фирме.
  "LEDGER_EXPORT_SETTINGS_SET",
  // Слайс KG: предприятие подключило Trientes Books — решение о том, где ведётся учёт.
  "BOOKS_CONNECTED",
  // Слайс DF: запрос доступа к закрытому досье специалиста. Просмотры сюда не
  // пишутся — у предприятия журнал про «кто что изменил», а «кто смотрел» по ТЗ
  // принадлежит специалисту и лежит у него.
  "DOSSIER_REQUESTED",
  // Слайс DJ: абонементы. Выпуск, повторный код, активация покупателем, посещение и его
  // отмена. Активация — действие **покупателя**, но в журнал предприятия она идёт: это
  // изменение состояния его обязательства, и продавцу надо видеть, когда абонемент ушёл
  // в руки.
  "PASS_ISSUED",
  // Подарочные сертификаты (слайс IU): выпуск и отмена — обязательство магазина.
  "CERTIFICATE_ISSUED",
  "CERTIFICATE_CANCELLED",
  "PASS_CODE_REISSUED",
  "PASS_ACTIVATED",
  "PASS_VISIT_MARKED",
  "PASS_VISIT_REVERTED",
  "PASS_CANCELLED",
  // Слайс DM: отзывы и вопросы покупателей. Сами отзывы в журнал не идут — их пишет
  // покупатель, а журнал предприятия про «кто у нас что сделал»; идут ответы магазина
  // и жалоба на отзыв (это обращение к платформе, и по журналу должно читаться, кто его
  // отправил).
  "REVIEW_REPLIED",
  "REVIEW_REPORTED",
  "QUESTION_ANSWERED",
  // Слайс DU: массовая загрузка номенклатуры. Пишется сам пакет (кто и когда залил, с
  // какими числами) и выгрузка номенклатуры: вынос данных за пределы платформы — другое
  // действие, чем их чтение (решение CL об экспорте чеков).
  "PRODUCTS_IMPORTED",
  "PRODUCTS_EXPORTED",
  // Видеокурс (слайс EC): уроки и выданные доступы.
  "COURSE_LESSON_ADDED",
  "COURSE_LESSON_UPDATED",
  "COURSE_LESSON_DELETED",
  "COURSE_ACCESS_GRANTED",
  "COURSE_ACCESS_REVOKED",
  // Разрешение производителя на продажу (слайс EF, ТЗ WPP 9.2): режим доступа к паспорту,
  // заявки продавцов, решения хозяина и список дилеров.
  "SELLER_ACCESS_MODE_SET",
  "SELLER_ACCESS_REQUESTED",
  "SELLER_ACCESS_APPROVED",
  "SELLER_ACCESS_REJECTED",
  "SELLER_ACCESS_REVOKED",
  "SELLER_ACCESS_RESTORED",
  "DEALER_ADDED",
  "DEALER_REMOVED",
  // Экспортный контроль и страны продаж (слайс EG, ТЗ WPP 9.3): блок паспорта,
  // решения производителя по странам и жёсткий фильтр платформы.
  "EXPORT_CONTROL_SET",
  "SELLER_COUNTRIES_DECIDED",
  "OFFER_EXPORT_HOLD",
  // Условия предложения по странам (слайс EI, ТЗ WPP 12.5): цена, налог, кэшбэк,
  // доставка и возврат для одной страны.
  "OFFER_COUNTRY_TERMS_SET",
  "OFFER_COUNTRY_TERMS_CLEARED",
  // Подтверждения экспертов (слайс FD, ТЗ WPP 5 и 6). Просьба и её отмена пишутся в
  // журнал **стюарда**, подпись, отказ и отзыв — в журнал эксперта: журнал отвечает на
  // «кто у нас что сделал», а узнаёт другая сторона уведомлением.
  "ATTESTATION_REQUESTED",
  "ATTESTATION_CANCELLED",
  "ATTESTATION_ISSUED",
  "ATTESTATION_DECLINED",
  "ATTESTATION_REVOKED",
  // Трудовой договор и расставание (слайс HK, ТЗ «Приём на работу и увольнение по
  // договору»). Две подписи — две строки: это два разных факта, и по журналу должно
  // читаться, кто из сторон поставил свою первым.
  "CONTRACT_SENT",
  "CONTRACT_SIGNED",
  "CONTRACT_COMPANY_SIGNED",
  "CONTRACT_DECLINED",
  "CONTRACT_WITHDRAWN",
  "CONTRACT_ENDED",
  "TERMINATION_SUBMITTED",
  "TERMINATION_NOTICE_SENT",
  "TERMINATION_ACCEPTED",
  "TERMINATION_WITHDRAWN",
  // Табель (слайс HL): в журнал идёт только ручная отметка времени — остальные строки
  // табеля это уже записанные факты со своими авторами (занятия, задачи, акты, чеки).
  "WORK_ENTRY_SET",
  "WORK_ENTRY_CLEARED",
  "TIMESHEET_EXPORTED",
] as const;

export type CompanyAction = (typeof COMPANY_ACTIONS)[number];

export async function logCompanyAction(input: {
  companyId: string;
  actorUserId: string | null;
  action: CompanyAction;
  subject?: string | null;
  meta?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    await prisma.companyActionLog.create({
      data: {
        companyId: input.companyId,
        actorUserId: input.actorUserId,
        action: input.action,
        subject: input.subject?.slice(0, 200) ?? null,
        meta: (input.meta ?? undefined) as never,
      },
    });
  } catch (error) {
    console.error("company_action_log_failed", input.companyId, input.action, error);
  }
}

/** Последние строки журнала. 200 — столько читает человек, а не выгрузка. */
export const JOURNAL_PAGE = 200;

export async function readJournal(companyId: string, take = JOURNAL_PAGE) {
  return prisma.companyActionLog.findMany({
    where: { companyId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      action: true,
      subject: true,
      meta: true,
      createdAt: true,
      actor: { select: { username: true, name: true, email: true } },
    },
  });
}
