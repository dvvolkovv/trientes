/**
 * Перевод интерфейсных строк на новый язык: messages/en.json → messages/<locale>.json.
 *
 * Почему скриптом, а не руками: в en.json ~1940 строк, и ручная правка такого
 * файла гарантированно расходится с источником по ключам. Здесь структура и
 * порядок ключей берутся из английского файла, так что расхождение невозможно
 * по построению — переводится только значение листа.
 *
 * Прогон идемпотентный: уже переведённые ключи не переспрашиваются (это важно,
 * потому что сеть рвётся, а платить за перевод второй раз незачем). Нужен
 * полный пересчёт — флаг --force.
 *
 *   npm run i18n                                         # все локали разом
 *   npx tsx scripts/translate-messages.ts hr             # перевести отсутствующее
 *   npx tsx scripts/translate-messages.ts hr --force     # перевести всё заново
 *   npx tsx scripts/translate-messages.ts hr --dump      # что осталось непереведённым
 *   npx tsx scripts/translate-messages.ts hr --restyle   # привести подписи кнопок к одной форме
 *
 * Переводят две службы: OpenAI (`TRANSLATE_MODEL`) и, когда у него кончились деньги или
 * ключа нет вовсе, gemini (`TRANSLATE_ENGINE`, `TRANSLATE_GEMINI_MODEL`).
 * Переключение автоматическое — разбор см. у `completeJson`.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import { config as loadEnv } from "dotenv";
import { SUPPORTED_LOCALES } from "../src/lib/locales";

loadEnv({ path: path.join(process.cwd(), ".env") });

type Node = string | string[] | Tree;
type Tree = { [k: string]: Node };

const LANGUAGE_NAMES: Record<string, string> = {
  hr: "Croatian (hrvatski)",
  ru: "Russian",
  de: "German",
  es: "Spanish",
  fr: "French",
  ja: "Japanese",
  ko: "Korean",
  "pt-BR": "Brazilian Portuguese",
  tr: "Turkish",
  "zh-CN": "Simplified Chinese",
  sk: "Slovak (slovenčina)",
  ar: "Modern Standard Arabic (العربية الفصحى)",
  pl: "Polish (polski)",
  it: "Italian (italiano)",
};

/**
 * Глоссарий нужен не для красоты: одно и то же слово в разных частях сайта
 * должно переводиться одинаково, иначе пользователь думает, что это разные
 * сущности. Модель сама по себе этого не гарантирует — она видит батч, а не
 * весь файл.
 */
const GLOSSARY: Record<string, string> = {
  ru: [
    "Trientes — brand name, never translate.",
    // Починка 18 декабря: подписи плиток кабинета говорили чужими словами —
    // «звонки» вместо вызовов, «котировки» вместо смет, «кейсы» вместо дел,
    // «забронированные» занятия вместо записи. Слова проекта: вызов, смета,
    // акт (DE), дело (AN), запись на занятие (DI; «бронирование» занято типом
    // позиции BOOKING).
    "call-out (service order) → вызов, never «звонок»",
    "quote (cost estimate) → смета, never «котировка»",
    "acceptance act → акт сдачи-приёмки",
    "compliance case → дело, never «кейс»",
    // Слайс HC: документ правил продажи предприятия. ТЗ зовёт его «Правила
    // продажи», а «условия продажи» в проекте уже заняты — так подписано поле
    // правил у самого предложения (BC) и рубрика загруженной бумаги (BV). Три
    // разные вещи под одним именем — болезнь BQ.
    "terms of sale (company document) → правила продажи, never «условия продажи»",
    // Слайс HO: налоговый консультант и закрытие месяца. Прогон перевода дал четыре
    // написания одного действия разом — «снова открыть», «повторно открыть»,
    // «переоткрыть», «открыть ещё раз» (болезнь BQ), и «компанию» там, где во всём
    // проекте «предприятие».
    "tax advisor → налоговый консультант",
    "close a period / close a month → закрыть период, закрыть месяц",
    "reopen (a month, a period) → открыть обратно (never «переоткрыть», never «повторно открыть», never «снова открыть»)",
    "client business → клиентское предприятие (never «компания-клиент»)",
    "accounting currency → валюта учёта; posting → проводка",
    "clause (of the rules) → пункт",
    "return window → срок возврата",
    "sign up for a class → записаться на занятие, never «забронировать»",
    "specialist → специалист, never «мастер» в подписях интерфейса",
    // Слайс GT: мастер запуска предприятия. «Company details» — именно «данные компании»:
    // «карточка предприятия» занята шагом «Карточка и точка на карте», и одно слово на две
    // вещи — болезнь BQ. «Optional» рядом с подсказкой шага по-русски «по желанию».
    "company details (launch step) → данные компании, never «карточка предприятия»",
    "optional (a step that is not required) → по желанию",
    "work mode → режим работы; advertising only → только реклама",
    "business activities → виды деятельности, never «занятия» (занятие — тип позиции)",
    "Pay button → кнопка «Оплатить»; company details → данные компании, never «реквизиты»",
    "gift → подарок; to give as a gift → подарить (never «дарение»); giver → даритель",
    "recipient (of a gift) → получатель; note (gift message) → пожелание",
    "pass (class pass) → абонемент; booking → запись (never «бронирование»)",
    // Слайс FS: обмен монеты между её сетями (TAL ↔ tTAL) по-русски «перенос
    // между сетями» — «трансфер» калька, а «перевод» занят переводами в самой
    // сети Taler (следующий слайс), и одно слово на две вещи — болезнь BQ.
    "cross-network transfer → перенос между сетями, never «трансфер»",
    // Слайс HK (трудовой договор): «resignation» по-русски — заявление об увольнении,
    // а не «отставка»; «notice period» — срок предупреждения (так в ТЗ), never
    // «уведомительный срок»; «rate» у человека — ставка (у монеты это курс, EI/CR).
    "employment contract → трудовой договор; services contract → договор услуг",
    "resignation → заявление об увольнении, never «отставка»/«увольнительная»",
    "notice period → срок предупреждения; probation → испытательный срок",
    "termination notice → уведомление об увольнении; last working day → последний рабочий день",
    "rate (pay) → ставка, never «тариф»; staff → сотрудники, never «персонал» в подписях плиток",
    // Слайс HL (табель): «task» в кабинете предприятия — **задача** (раздел «Задачи», BF),
    // а не «задание» — то слово занято заданием для ИИ (GL); «monthly salary» — оклад;
    // «payroll» — ведомость и выплата, never «запуск зарплаты»; «work entry» — отметка
    // рабочего времени.
    "timesheet → табель; accrual → начисление; work day → рабочий день",
    "task (company task) → задача (never «задание»)",
    "monthly salary → оклад; payroll → ведомость и выплата (never «запуск зарплаты»)",
    "payout wallet → кошелёк для выплат; work entry → отметка рабочего времени",
    // Слайс GJ: голосовой ввод с ИИ-правкой. «AI» во всём проекте по-русски «ИИ»
    // (ИИ-проверка DQ, ИИ-помощник DN); распознанное зовётся «распознано», а не
    // «транскрипцией» — это слово человеку ничего не говорит.
    "AI → ИИ; edit with AI → отредактировать через ИИ (never «отредактировать ИИ»)",
    "dictate → надиктовать (never «продиктовать»); recognised text → распознано",
    "speech recognition → распознавание речи; filler words → слова-паразиты",
    // Слайс FU: платёжный документ в проекте зовётся счётом, служба — службой оплаты.
    "invoice → счёт (never «инвойс»); payment service → служба оплаты; buy → купить",
    "transfer (inside the Taler network) → перевод; transfer count → число переводов",
    // Слайс FG (выгрузка и удаление): «export» здесь не «экспорт» — так в проекте
    // зовётся вывоз номенклатуры (DU) и отчётов (CL); о своих данных по-русски
    // говорят «выгрузка». «Account» — учётная запись, never «аккаунт»/«профиль»:
    // профиль это экран, а удаляется именно запись.
    "data export (own personal data) → выгрузка данных, never «экспорт»",
    "account → учётная запись, never «аккаунт»; delete account → удалить учётную запись",
    "session → сеанс, never «сессия»; two-factor → второй фактор; compliance case → дело комплайнса",
    "cashback → кэшбэк (never «кешбэк»); loyalty → лояльность; level (client tier) → уровень",
    // Слайс GI (реферальные рекомендации): «claim a link» по-русски — **закрепить за
    // собой**, а не «забрать»: забирают вещь, а ссылка закрепляется за человеком, и
    // «забрал(а)» ещё и обязывает к роду (правило DI). Начисления, а не «выплаты»:
    // выплачивает кошелёк, которого нет.
    "referral → реферальный; recommender → рекомендатель; recommendation → рекомендация",
    "claim a link → закрепить за собой (never «забрать»); payout → начисление",
    // «return window» — это тот же **срок возврата**, что в условиях продавца (DR, EJ):
    // «окно возврата» читается калькой и разводит одну вещь по двум словам (BQ).
    "return window → срок возврата (never «окно возврата»)",
    "merchant → продавец; product passport → паспорт товара; offer → предложение",
    "rate (percentage) → ставка; shelf (sales warehouse) → полка",
    "customer → покупатель (never «клиент»); conversation / thread → диалог",
    // Слайс EE (согласование блоков): «lock a version» по-русски это **закрепить**, а
    // не «заблокировать» — последнее читается как «запрещена». Одна вещь — одно имя:
    // согласующий, а не «утверждающий»/«ревьюер» вперемешку (болезнь BQ).
    "lock a version → закрепить версию (never «заблокировать»); locked version → закреплённая версия",
    "reviewer / approver (block approval) → согласующий; approval step → шаг согласования",
    "hash → хэш (never «хеш»); snapshot → снимок",
    // Слайс EQ (оптовый прайс производителя, ТЗ 18): «price list» по-русски **прайс**, а
    // не «прайс-лист» — в ТЗ раздела 18 он зовётся прайсом, и одна вещь двумя именами это
    // болезнь BQ. «Special price» — **особая** цена (так в ТЗ), а не «специальная».
    // Контрагент производителя — **продавец** (ТЗ: «цена для группы продавцов»), даже
    // когда он покупает: покупатель у нас занят тем, кто покупает в магазине.
    "price list → прайс (never «прайс-лист»); wholesale price → оптовая цена",
    "special price → особая цена; negotiation (about price) → согласование цены",
    "recommended retail price → рекомендованная розничная цена",
    "individual contract → индивидуальный договор (never «контракт»)",
    // Слайс ES (политики паспорта, ТЗ 19.2): «seller access» — доступ **продавцов** (так
    // в ТЗ 9.2 и в самом разделе доступа), а «catalogue category» — категория каталога:
    // «рубрика» занята справочником рубрик DX, «номенклатура» — массовой загрузкой DU, и
    // одно слово на две вещи это болезнь BQ.
    // Слайс ET (соцсети бренда, ТЗ 23.2): «brand online» на карточке — раздел «Бренд в
    // сети», а не «онлайн бренда» (калька, прогон перевёл так). «Social links» —
    // ссылки, а не «соцсети»: в поле лежит адрес, и у бренда там бывает и сайт.
    "brand online (card section) → бренд в сети; social link → ссылка бренда",
    // Слайс HD (фирменный QR, ТЗ «Фирменный QR-код с логотипом»): у вещи одно имя —
    // **фирменный**. Прогон дал «брендовое оформление» и «брендированный код» рядом с
    // «фирменным QR» — та же болезнь BQ. «Mark» в середине кода — знак, а не «марка» и не
    // «логотип»: логотип у предприятия один и живёт в карточке, а для кода бывает свой
    // квадратный знак.
    "branded QR → фирменный QR (never «брендовый», never «брендированный»)",
    "mark (in the middle of a QR) → знак; error correction → коррекция ошибок",
    "share link → ссылка «Поделиться»; communications gateway → шлюз связи",
    "policy template → шаблон политик; seller access → доступ продавцов",
    "student (of a class) → ученик, never «студент»; private note → личная заметка",
    // Слайс FP (вложения переписки): «voice message» — голосовое сообщение (так в ТЗ
    // специалиста), а не «голосовая заметка»: одна вещь — одно имя (болезнь BQ).
    // «My place» — моё место, как в CD и BZ, а не «местоположение»; «attachment» —
    // вложение, как в переписке комплайнса AO.
    "voice message → голосовое сообщение (never «голосовая заметка»); attachment → вложение",
    "my place / current place → моё место (never «местоположение»); place on the map → место на карте",
    // Разбор FN (два выключателя обмена): «trading» по-русски **торговля**, а не «торги»
    // — торгами в проекте ничего не зовётся, а «торговля этой монетой» уже стоит в
    // карточке. «Deposits and payouts» — ввод и вывод **монеты**, без «средств»: в
    // карточке речь об одной монете, а не о счёте.
    "trading → торговля, never «торги»; deposits and payouts → ввод и вывод",
    // Слайс FQ (заявленный объём): наш обмен зовётся **обменом**, а «биржа» в
    // проекте — строка каталога CEX; «order book» — книга заявок (так зовётся и
    // сама служба заявок), «swap» — обмен, never «своп».
    "our exchange / exchange operator → наш обмен / оператор обмена (never «биржа»)",
    "order book → книга заявок (never «книга ордеров»); swap → обмен (never «своп»)",
    "reported by the operator → по данным оператора; our own reading → наше чтение",
    "roster (class attendees) → список группы; teacher → преподаватель",
    // Слайс HQ (после занятия): «praise» — **похвала**, а не «оценка» и не «звёздочка»:
    // шкалы в ней нет (решение B разбора от 10 декабря), это отметка преподавателя.
    // «Thank-you» — благодарность, а не «спасибо-сообщение».
    "praise (of a student) → похвала (never «оценка», never «звёздочка»)",
    "thank-you after a class → благодарность после занятия",
    // Род преподавателя и ученика в этих строках не известен, и глагол прошедшего
    // времени его обязывает (правило DI/DV): держим страдательный залог — «отмечена
    // преподавателем», а не «преподаватель отметил».
    "was praised by the teacher → похвалена преподавателем (passive, never «оценена»)",
    // Слайс GZ (карточки учеников): «email» по-русски — **почта**, как во всём проекте
    // (в переписке, в профиле, в вестях), а не «e-mail»/«email» вперемешку (болезнь BQ).
    // «Contacts» — контакты; «to share contacts» — открыть контакты, а не «поделиться»:
    // открывает их человек, и слово должно совпадать с кнопкой у него в кабинете.
    "email (a person's address) → почта (never «e-mail», never «email»)",
    "share contacts → открыть контакты; take back → забрать назад",
    "ask for contacts → попросить контакты (never «запросить»)",
    // Слайс EU (акции продавца, ТЗ 25): «sale» в смысле уценки — **акция** (так в ТЗ
    // раздела 25), а не «распродажа» вперемешку; «sale» в смысле продажи остаётся
    // продажей (чек, касса). «Urgent clearance» — срочная распродажа (так в ТЗ 25.2),
    // это отметка, а не второе имя акции. «Stale stock» — залежавшийся остаток.
    "sale (markdown on an offer) → акция; urgent clearance → срочная распродажа",
    "stale stock → залежавшийся остаток; whole remaining stock → весь остаток",
    "markdown → уценка; discount → скидка (never «дискаунт»)",
    "catalogue category → категория каталога (never «рубрика», never «номенклатура»)",
    "reorder point → точка заказа (never «точка дозаказа»)",
    // Слайс EV (заявка на закупку, ТЗ 15.5): «responsible buyer» — **товаровед** (так в
    // ТЗ), а не «закупщик»; «approval» — **утверждение**, а не «одобрение» (ТЗ: «кто
    // утвердил»), иначе одна вещь двумя именами (болезнь BQ). «Pack size» — кратность
    // упаковки (так в ТЗ), «lead time» — срок поставки, «receipt» — чек (never
    // «поступление»): прогон перевёл «receipts are weeks old» как «поступления».
    "responsible buyer → товаровед (never «закупщик»); purchase request → заявка на закупку",
    "approval → утверждение (never «одобрение»); approve → утвердить (never «согласовать»)",
    "pack size → кратность упаковки; lead time → срок поставки",
    "suggestion (computed correction) → поправка; apply a suggestion → применить поправку",
    // Слайс EF (разрешение производителя на продажу): «request» в этой линии — **заявка**
    // (так в ТЗ и так во всём проекте: заявка на владение, заявка на листинг), а не
    // «запрос»; «permission» — разрешение, «dealer» — дилер.
    "request (to sell a passport) → заявка, never «запрос»; permission → разрешение; dealer → дилер",
    // Слайс GY (обращения в поддержку): на одном экране стоят «Новая заявка»,
    // «Отправить заявку» и «Ваши заявки» — значит и остальные строки зовут это
    // заявкой, а не запросом (болезнь BQ: одна вещь двумя словами).
    "support request → заявка в поддержку, never «запрос»; support → поддержка",
    // Слайс EH (запрещённые и ограниченные товары): «restricted group» — одно имя во
    // всём интерфейсе («группа ограничений»), иначе форма и карточка покупателя назовут
    // одну вещь двумя словами (болезнь BQ). «Strike» по-русски не «страйк» — это
    // спортивный жаргон; у нас это снятое надзором.
    "restricted group → группа ограничений (одинаково в форме и на карточке)",
    // Слайс EM (открытый API): «endpoint» по-русски — **адрес**, «rate limit» —
    // ограничение частоты, «slice» в интерфейсе не употребляем вовсе (внутреннее слово,
    // и «срез» читается как нарезка), «suspended by moderators» — снято надзором.
    "endpoint → адрес; rate limit → ограничение частоты; scope (API key right) → право ключа",
    "product range → номенклатура; developer portal → портал для разработчиков",
    // Слайс EK (права на медиа): «rights claim» — **жалоба правообладателя**, а не
    // «претензия»: жалобой в проекте зовётся и жалоба на точку (AQ), и на паспорт (EH),
    // и на отзыв (DM), а два слова на одну вещь — болезнь BQ.
    "rights claim → жалоба правообладателя (never «претензия»); rights holder → правообладатель",
    "media file → материал (в этой линии), never «медиафайл»; to hide (a file) → скрыть",
    "country profile → страновой профиль; compliance → соответствие (never «комплаенс» в этой линии)",
    // Слайс HA (налоговый профиль страны): «small enterprise» — **малое предприятие** (так
    // в ТЗ и в самом Kleinunternehmer), а не «малый бизнес»: слово «бизнес» в проекте
    // означает предприятие (болезнь BQ, пара заведена в GX). «Guidance» профиля — это
    // **подсказки**, а не «рекомендации»: рекомендацией в проекте зовётся реферальная
    // ссылка (слайс GI).
    "small enterprise → малое предприятие (never «малый бизнес»); guidance (of a country profile) → подсказки (never «рекомендации»)",
    "tax adviser → налоговый консультант; needs a check → требует проверки; VAT return → декларация по НДС",
    // Слайс FB (единицы и размеры, ТЗ 17): «size chart» — **размерная сетка** (так в ТЗ),
    // а не «таблица размеров» вперемешку; «measurement» в этой таблице — **мерка** (обхват
    // груди, длина стопы), а не «измерение»; «label» у размера — **бирка**, а не «ярлык».
    // Одна вещь — одно имя (болезнь BQ).
    "size chart → размерная сетка (never «таблица размеров»); measurement (in a size chart) → мерка",
    "on the label (garment size) → на бирке (never «на ярлыке»)",
    "unit system → система единиц; US customary → система мер США; imperial → имперская",
    "conversion (of units) → пересчёт (never «конвертация»)",
    "certification mark → знак сертификации; HS code → HS-код; country of origin → страна происхождения",
    "banned → запрещённый; taken down (by supervision) → снято надзором, never «страйк»",
    // Слайс FF: рабочее пространство паспорта. «resolve» прогон перевёл как
    // «урегулировать» — три слова на одно состояние (болезнь BQ).
    "passport workspace → рабочее пространство паспорта; note (on a block) → заметка",
    "to resolve a note → закрыть вопрос (never «урегулировать», never «решить»)",
    "completeness → полнота; block (of a passport) → блок",
    // Слайс DB: услуги заказывают, а не покупают — вторая сторона нитки со
    // специалистом это заказчик, а «свободен сейчас» взято из согласованного макета.
    "specialist → специалист; in a services thread the other side → заказчик",
    "available now → свободен сейчас; travel area → зона выезда; trade / skill → профессия",
    // Слайс DE: «on-site findings» перевелось как «результаты осмотра», тогда как
    // ТЗ владельца зовёт этот документ дефектовкой — одна вещь двумя именами
    // (болезнь BQ). Акт и смета — тоже слова самого ТЗ.
    // Слайс GF: у специалиста «направление услуг» (так в ТЗ), и это **не** то же
    // «направление», что второй уровень справочника рубрик (DX) — полная форма их
    // и различает; «format» тут способ исполнения, а не вид услуги (DY).
    "service line → направление услуг (never «услуга», never «специализация»)",
    "format (of a service line) → формат; paused (a service line) → на паузе",
    // «Working as» — это от чьего имени исполняется заказ, и переводить его
    // «форматом работы» нельзя: формат рядом и значит другое (болезнь BQ).
    "working as (who performs the order) → от чьего имени (never «формат работы»)",
    "availability (free now) → свободен сейчас (never «наличие»: оно про остаток)",
    "language lessons → уроки языков (never «языковые уроки»)",
    "on-site findings → дефектовка; quote (service estimate) → смета",
    "handover act → акт сдачи-приёмки; service order → заказ; call (hire a specialist) → вызов",
    "listing (a private ad on the map) → объявление, never «листинг»; mini passport → мини-паспорт",
    // Слайс ED: участники паспорта (ТЗ 6 и 6.1). «Steward/owner of the passport» —
    // строго «владелец паспорта»: «куратор» в проекте занят карточками монет, и одно
    // слово на две вещи читалось бы как чужая роль (болезнь BQ). Раздел кабинета зовётся
    // «Товары», а не «Продукты», и предприятие у нас проходит модерацию, а не «публикуется».
    "passport steward / passport owner → владелец паспорта (never «куратор»)",
    "passport participant → участник паспорта; block (part of a passport) → блок",
    "Products section → раздел «Товары»; listed company → предприятие, прошедшее модерацию",
    // Весть о решении модератора (починка 19 декабря): адресат — предприятие,
    // и звать его «компанией» значит дать одной вещи два имени (болезнь BQ).
    "your company (in a notification) → ваше предприятие, never «ваша компания»",
    // Починка 19 декабря: на экранах кабинета одна вещь звалась то «компанией»,
    // то «предприятием» (127 строк, болезнь BQ). Слово одно — предприятие;
    // «данные компании» мастера запуска (GT) остаются исключением и переведены.
    "company (the merchant org) → предприятие, never «компания»",
    // Слайс DV: отзыв партии (ТЗ 12.3). «Recall» нельзя переводить «отзывом» в смысле
    // мнения покупателя — это слово занято отзывами DM, и одно слово на две вещи
    // читалось бы как «покупатель написал отзыв» (болезнь BQ). «Batch» строго партия:
    // «пакет» занят пакетом загрузки номенклатуры DU.
    "recall (manufacturer withdraws a batch) → отзыв партии (never просто «отзыв»)",
    "batch → партия (never «пакет»); serial number → серийный номер",
    "recalled batch → отозванная партия (ж. р.: «партия отозвана», never «отозван»)",
    "best-before date / expiry → срок годности; incoming stock → приход (never «чек»)",
    "discontinued → снят с производства; to lift a recall → отменить отзыв",
    // Слайс DJ: абонемент, его код и посещения. «Pass» нельзя переводить «пропуском» —
    // пропуск это бумажка на вход, а тут оплаченное право ходить; «visit» строго
    // «посещение», иначе на карточке и в письме окажутся два разных слова (болезнь BQ).
    "pass (prepaid visits) → абонемент (never «пропуск», never «проходка»)",
    "activation code → код активации; visit (one use of a pass) → посещение",
    "holder → владелец; to activate → активировать; valid (period) → действует",
    "issued to (name on a pass before activation) → кому выписан (never «владелец»)",
    // Слайс DI: ТЗ зовёт запись на занятие «записаться», а «забронировать» занято
    // отдельным типом позиции (бронирование ресурса) — путать их нельзя. Отметку
    // прихода держим без рода: «пришёл»/«присутствовал» по-русски обязывают к полу.
    "to book a class → записаться; booking (a class place) → запись (never «бронирование»)",
    "pay at the door → оплата на входе; cash → наличные; receipt → чек (never «квитанция»)",
    // Слайс HM: личная бухгалтерия самозанятого. ТЗ зовёт её «бухгалтерией», владельца —
    // самозанятым, а счёт счётом (не «инвойсом»); «расход» нельзя переводить «тратой»:
    // в отчётности проекта расход это строка учёта, а не бытовое слово.
    "self-employed → самозанятый; my accounting → моя бухгалтерия; invoice → счёт",
    "expense → расход (never «трата»); accounting currency → валюта учёта",
    "tax consultant → налоговый консультант; payout wallet → кошелёк для оплат",
    "class / session → занятие; slot → слот; attendance → приход; no-show → неявка",
    // Слайс DF: закрытое досье. ТЗ владельца зовёт его досье, а бумаги —
    // дипломами, сертификатами и допусками; «paper/document» в этом разделе это
    // бумага или документ, но не «справка» и не «файл».
    "dossier → досье; work permit → допуск; paper (dossier document) → документ",
    // Слайс DX: справочник рубрик. ТЗ владельца зовёт уровни дерева «раздел →
    // направление → стиль», и «направление» нельзя переводить «категорией»: категория
    // каталога — другая, уже существующая ось (болезнь BQ «одна вещь двумя именами»).
    // Слайс ER: режимы цены. ТЗ владельца зовёт их «договорная», «по запросу»,
    // «по объёму», а ступень — ступенью; «уровень» занят уровнем лояльности (BD) и
    // уровнем полноты паспорта (DG), и третьего смысла ему давать нельзя (болезнь BQ).
    "price tier → ступень (never «уровень»); volume tiers → ступени по объёму",
    "negotiable price → цена договорная; price on request → цена по запросу",
    "price request → заявка о цене (never «запрос цены»); round (of negotiation) → ход",
    "rubric → рубрика (never «категория»); rubric directory → справочник рубрик",
    "section (top level of the rubric tree) → раздел; direction (second level) → направление",
    "style (third level, e.g. hatha yoga) → стиль; field template → шаблон полей",
    "field library → библиотека полей; format (on site / online / video course) → вид",
    // Слайс DY: три вида в одном паспорте. Слова переключателя названы в самом ТЗ, и
    // «формат» в них не входит: у нас это «вид занятия» (решение DX выше).
    "in studio → в студии; online live → онлайн live; video course → видеокурс",
    "tab (a format inside one passport) → вкладка вида; switcher → переключатель",
    // Слайс DZ: онлайн live. «Онлайн-занятие» пишется через дефис, а «live stream» это
    // трансляция — «стрим» в интерфейсе проекта не встречается ни раз.
    "online class → онлайн-занятие (через дефис); live stream → трансляция (never «стрим»)",
    "stream link → ссылка на трансляцию; reminder → напоминание",
    // Слайс EA: лист ожидания. Прогон дал три имени одной вещи разом («Ожидание места»,
    // «Список ожидания», «очередь») — это болезнь BQ, и одно слово тут из ТЗ.
    "waiting list → лист ожидания (never «список ожидания», never «ожидание места»)",
    "to hold a seat → удерживать место; late cancellation → поздняя отмена",
    // Живой прогон DX: «catalogue» в разделе рубрик перевелось «номенклатурой» —
    // слово из глоссария DU про массовую загрузку. Публичный каталог это каталог.
    "catalogue (the public product catalogue) → каталог (номенклатура — только про массовую загрузку)",
    // Слайс DU: массовая загрузка. «Batch» строго «пакет»: слово «партия» занято
    // производственной партией товара (отзыв партии, ТЗ 12.3), и одно слово на две
    // вещи — болезнь BQ. «Catalogue/range» в этом разделе — номенклатура (так в ТЗ), а
    // «attach an offer» — подключить (так же, как «подключиться к паспорту» в DH).
    "batch (bulk upload) → пакет (never «партия»); catalogue / range → номенклатура",
    "to attach an offer → подключить предложение; article number → артикул",
    "grant access → открыть доступ; revoke access → отозвать доступ; hiring → наём",
    // Слайс GG (видимость для компаний, ТЗ универсального профиля). «Offer» здесь —
    // **предложение** предприятия человеку, а не «оффер» и не «предложение продавца»
    // (цена живёт своим словом в BC); «CV» строго резюме, и «employment type» —
    // тип занятости словами самого ТЗ.
    "offer (from a business to a person) → предложение (never «оффер»); CV / resume → резюме",
    "open to offers → открыт для предложений; employment type → тип занятости",
    "one-off job → разовый заказ; part-time → частичная занятость; full-time → полная занятость",
    // Слайс FE (блок «Происхождение», ТЗ 5): слова из самого ТЗ. «Цепочка поставки» в
    // единственном числе — прогон дал «цепочку поставок» рядом с ней, а одна вещь двумя
    // именами это болезнь BQ; «сырьё» не «материалы» (состав живёт в описании), и
    // «страна происхождения» одна на все экраны.
    "provenance → происхождение; supply chain → цепочка поставки (never «цепочка поставок»)",
    "raw material → сырьё; country of manufacture / country of origin → страна происхождения",
    "transport (a supply chain stage) → перевозка (never «транспорт»)",
    // Слайс EW (паспорт как канал закупки, ТЗ 15.5 п. 4): «производитель» — владелец
    // паспорта (так в ТЗ), «заявка на закупку» и «товаровед» — слова самого ТЗ, а
    // «propose changes» это **предложить изменения**, а не «запросить правки»: правит
    // документ покупатель, поставщик только предлагает.
    "producer (passport owner) → производитель; purchase order → заказ поставщику",
    "to propose changes → предложить изменения; to accept changes → принять изменения",
    "a line drops out → строка исключается (never «отпадает»)",
    // Слайс FD (подтверждения экспертов, ТЗ WPP 5 и 6). Прогон дал «L4 присваивается по
    // **очному** подтверждению» — смена смысла: `live` здесь «действующее». «Verifier» в
    // ТЗ — верификатор; слово «проверяющий» занято сотрудником платформы в очередях
    // (AP, AS), и одно слово на две роли читалось бы как наш же модератор.
    "live (confirmation, grant, offer) → действующий (never «очный», never «живой эфир»)",
    "attestation / confirmation (by an expert) → подтверждение; verifier → верификатор",
    "expert mark → признак эксперта (never «отметка»); report (expert paper) → заключение (never «отчёт», never «протокол»)",
    // Слайс DR: налог в чеке. «Tax regime» это именно режим (а не «система» и не
    // «статус»), «net» рядом с налогом — база, а не «нетто»; «not registered for VAT»
    // по-русски «не плательщик НДС», иначе читается как «не зарегистрирован» вообще.
    "tax → налог; tax rate → ставка налога; VAT → НДС; tax regime → налоговый режим",
    "net (amount before tax) → база; not registered for VAT → не плательщик НДС",
    // Слайс DS: в проекте предприятие называется предприятием (а не «компанией»), и
    // «где есть рядом» — слова самого ТЗ: «доступно рядом» читалось бы как про товар,
    // а речь о месте.
    // Слайс EL: аналитика производителя. «Checkbox» в проекте зовётся галочкой (так в
    // DH: «Поставьте галочку согласия выше»), а «sales volume» — объёмом продаж: «объём»
    // в одиночку читается как литраж товара.
    "checkbox → галочка (never «флажок»); to tick → поставить; sales volume → объём продаж",
    "business / company → предприятие; nearby (places with the item) → где есть рядом",
    // Слайс GX (группы админки): раздел «Companies» в полосе админки — это
    // **Предприятия**, а не «Компании»: во всём проекте предприятие зовётся
    // предприятием (глоссарий выше), и две разные подписи одной вещи — болезнь BQ.
    // «Coin requests» — заявки, а не «запросы» (правило EF).
    "admin section Companies → Предприятия; coin requests → заявки на монеты",
    // Слайс CM: «Receipts today» перевелось как «Чеки оформления заказа сегодня».
    "receipt (sales document) → чек (never «квитанция», never «оформление заказа»)",
    "pin (marker on the map) → метка (never «пин», never «булавка»)",
    // Слайс CP: «business card» перевелось как «визитка», «link id» — как «ID ссылки».
    "business card (company storefront) → карточка магазина (never «визитка»)",
    "link id / shop id → номер ссылки / номер магазина (never «ID», never «айди»)",
    // Слайс CR: одна вещь получила три имени — «Криптовалютный реестр» на плитке,
    // «Криптожурнал» в заголовке и «криптожурнал» в журнале (болезнь BQ).
    "crypto ledger → криптоучёт (never «криптожурнал», never «криптовалютный реестр»)",
    // 2 декабря: плитка способа оплаты «Crypto» так и осталась английской.
    "crypto (way to pay) → криптовалюта (never «Crypto», never «крипта»)",
    "acquiring / payment service → эквайринг",
    "sanctions list → санкционный список; checked against → сверено с",
    // Там же: «rate» в криптоучёте — это курс обмена, а не процентная ставка, и
    // по-русски «по ставке 57 289 € за монету» читается про проценты.
    "rate (exchange rate, currency per coin) → курс (never «ставка»)",
    // Слайс по ТЗ пути предприятия: у точки приёма в проекте одно имя, и
    // «локация» рядом с ним читается как вторая сущность.
    "location (point of sale) → точка (never «локация»)",
    "showcase (company storefront page) → витрина; payment acceptance / acquiring → приём платежей",
    // Слайс DH: черновик паспорта и публикация в облако. «Draft» легко уезжает в
    // «проект» или «набросок», а Trientes cloud — в «облако Триентес» латиницей.
    "draft (unpublished passport) → черновик (never «проект», never «набросок»)",
    "Trientes cloud → облако Trientes; publish → опубликовать; consent → согласие",
    // Слайс GL: картинки товара с ИИ. «Prompt» на экране не показываем вовсе — у
    // человека это **задание**; «edit» здесь — правка кадра, а не редактирование текста.
    "edit (of a photo) → правка (never «редактирование»)",
    "task (what the seller asks the AI to do) → задание (never «промпт», never «запрос»)",
    "AI-made picture → картинка, созданная ИИ; verdict → вердикт",
    // Слайс DK: мастер создания. «Wizard» нельзя переводить «волшебником», а шаг
    // «Availability» — это наличие (ТЗ), не «доступность»: доступность у нас про
    // права доступа. «Item type» — тип позиции, как в реестре DG.
    "wizard (step-by-step form) → мастер (never «волшебник», never «помощник»)",
    "availability (stock or schedule) → наличие (never «доступность»)",
    // «Stock» — это остаток числом, а «наличие» — ответ «есть / нет», который видит
    // покупатель (решение BC). Одно слово на две вещи — болезнь BQ.
    "stock (quantity on hand) → остаток (never «наличие»)",
    "purchase order → заказ поставщику (never «заявка на закупку» в кабинете)",
    // Слайс FC: «claim» в паспорте товара — заявка производителя, а не жалоба.
    "manufacturer claim → заявка производителя (never «жалоба», never «претензия»)",
    "trademark → товарный знак; registry (trademark office) → реестр",
    "moderator / reviewer → проверяющий (never «согласующий» вне раздела согласования)",
    "item type → тип позиции; basics (first wizard step) → основное",
    // Там же: «Preview and publish» прогон перевёл как «Предпросмотр и опубликовать» —
    // в названии шага обе части обязаны быть существительными.
    "preview and publish (step name) → предпросмотр и публикация",
  ].join("\n"),
  hr: [
    "Trientes — brand name, never translate.",
    // Слайс GT: мастер запуска предприятия. «Company details» — именно «данные компании»:
    // «карточка предприятия» занята шагом «Карточка и точка на карте», и одно слово на две
    // вещи — болезнь BQ. «Optional» рядом с подсказкой шага по-русски «по желанию».
    "company details (launch step) → данные компании, never «карточка предприятия»",
    "optional (a step that is not required) → по желанию",
    "work mode → режим работы; advertising only → только реклама",
    "business activities → виды деятельности, never «занятия» (занятие — тип позиции)",
    "Pay button → кнопка «Оплатить»; company details → данные компании, never «реквизиты»",
    "lot (batch of goods) → партия (never «лот»)",
    "margin → маржа (never «наценка»: наценка — надбавка к себестоимости, это другое число)",
    "purchase price / unit cost → закупочная цена, себестоимость единицы (never «стоимость»)",
    "cost of goods sold → себестоимость продаж; stock at cost → остаток по себестоимости",
    "accounting → бухгалтерия (never «бухучёт»); posting → проводка; posting journal → журнал проводок",
    "accounting currency → валюта учёта; source document → первичный документ",
    "settlements with buyers → расчёты с покупателями (never «дебиторка»); cash and bank → денежные средства (never «наличные» — так зовётся способ оплаты в кассе)",
    "return (of goods) → возврат; return request → заявка на возврат (never «запрос»); refund → возврат денег",
    // Чек в проекте **отменяют** (`SALE_CANCELLED` — «Чек отменён»); «аннулировать»
    // развело бы одно действие по двум словам (болезнь BQ).
    "cancel a receipt → отменить чек (never «аннулировать»)",
    "dispute → спор (never «диспут»); to uphold a refusal → оставить отказ в силе",
    "return period / return window → срок возврата (never «окно возврата»)",
    "receipt (sale document) → чек (never «квитанция»); to cancel a receipt → отменить чек",
    "stock adjustment → поправка остатка; shortage and surplus → недостачи и излишки",
    "coin → kovanica; token → token; blockchain → blockchain; wallet → novčanik",
    "exchange (trading venue) → burza; swap → zamjena; DEX → DEX",
    "watchlist → popis praćenja; market cap → tržišna kapitalizacija",
    "circulating supply → ponuda u optjecaju; total supply → ukupna ponuda",
    "fee → naknada; gas → gas; block → blok; finality → konačnost",
    "staking → stakanje; validator → validator; mining → rudarenje",
    "listing → uvrštenje; request → zahtjev; alert → upozorenje",
    "cabinet (user area) → profil; business cabinet → poslovni profil",
    "point (physical place accepting crypto) → lokacija",
    "merchant → trgovac; navigator (map of places) → navigator",
    "sign in → prijava; sign up / register → registracija; settings → postavke",
    "Use the formal-neutral register common on Croatian product UIs (infinitive or 2nd person plural, not 'ti').",
  ].join("\n"),
  sk: [
    "Trientes — brand name, never translate.",
    // Слайс GT: мастер запуска предприятия. «Company details» — именно «данные компании»:
    // «карточка предприятия» занята шагом «Карточка и точка на карте», и одно слово на две
    // вещи — болезнь BQ. «Optional» рядом с подсказкой шага по-русски «по желанию».
    "company details (launch step) → данные компании, never «карточка предприятия»",
    "optional (a step that is not required) → по желанию",
    "work mode → режим работы; advertising only → только реклама",
    "business activities → виды деятельности, never «занятия» (занятие — тип позиции)",
    "Pay button → кнопка «Оплатить»; company details → данные компании, never «реквизиты»",
    "coin → minca; token → token; blockchain → blockchain; wallet → peňaženka",
    "exchange (trading venue) → burza; swap → výmena; DEX → DEX",
    "watchlist → zoznam sledovaných; market cap → trhová kapitalizácia",
    "circulating supply → ponuka v obehu; total supply → celková ponuka",
    "fee → poplatok; gas → gas; block → blok; finality → finalita",
    "staking → staking; validator → validátor; mining → mining",
    "listing → zaradenie; request → žiadosť; alert → upozornenie",
    "cabinet (user area) → profil; business cabinet → firemný profil",
    "point (physical place accepting crypto) → miesto",
    "merchant → obchodník; navigator (map of places) → navigátor",
    "sign in → prihlásenie; sign up / register → registrácia; settings → nastavenia",
    "compliance case → prípad; queue → front; checklist → kontrolný zoznam",
    "Address the user as 'vy' (2nd person plural), the register common on Slovak product UIs.",
  ].join("\n"),
  // Слайс FH (письмо справа налево). Арабский — первая RTL-локаль проекта, и у него
  // две особые просьбы, которых у латинских языков нет: стрелка внутри строки
  // («было → стало») в арабском абзаце обязана смотреть влево, а латинские слова,
  // которые мы не переводим (тикеры, названия сетей, бренд), должны остаться
  // латиницей — транслитерация «بتكوين» рядом с числом ничего не говорит.
  ar: [
    "Trientes — brand name, never translate or transliterate.",
    "Keep Latin script for tickers, network names and brands: BTC, ETH, TAL, Taler, Polkadot, Binance.",
    "Arrows inside a sentence mean direction of change (before → after): write them as «←» in Arabic, not «→».",
    "Digits stay Western Arabic (0123456789) — the UI formats numbers itself; never rewrite them as ٠١٢٣.",
    "coin → عملة; token → رمز; blockchain → بلوكشين; wallet → محفظة",
    "exchange (trading venue) → منصة تداول; swap → مبادلة; DEX → منصة لامركزية",
    "watchlist → قائمة المتابعة; market cap → القيمة السوقية",
    "circulating supply → المعروض المتداول; total supply → المعروض الكلي",
    "fee → رسوم; gas → غاز; block → كتلة; finality → النهائية",
    "staking → ستيكينغ; validator → مُدقِّق; mining → تعدين",
    "listing → إدراج; request → طلب; alert → تنبيه; queue → قائمة الانتظار",
    "cabinet (user area) → حسابي; business cabinet → حساب المنشأة; account → حساب",
    "point (physical place accepting crypto) → موقع; navigator (map of places) → المستكشف",
    "merchant → تاجر; product passport → بطاقة المنتج; offer → عرض البيع",
    "customer → مشتري; conversation / thread → محادثة; receipt → إيصال",
    "specialist → أخصائي; order (service order) → طلب خدمة; class (lesson) → حصة",
    "data export (own personal data) → تصدير بياناتك; delete account → حذف الحساب",
    "Address the user with the plural-polite form (أنتم/حسابك) as Arabic product UIs do.",
  ].join("\n"),
  // Слайс HF (языки первых рынков по ТЗ аналитика, этап 3). Польский и итальянский —
  // первые языки, заведённые не «для полноты», а под названный рынок, поэтому глоссарий
  // у них такой же плотный, как у словацкого: термины проекта должны звучать одинаково
  // во всех разделах, иначе человек читает их как разные сущности (болезнь BQ).
  pl: [
    "Trientes — brand name, never translate.",
    "coin → moneta; token → token; blockchain → blockchain; wallet → portfel",
    "exchange (trading venue) → giełda; swap → wymiana; DEX → DEX",
    "watchlist → obserwowane; market cap → kapitalizacja rynkowa",
    "circulating supply → podaż w obiegu; total supply → podaż całkowita",
    "fee → opłata; gas → gas; block → blok; finality → finalność",
    "staking → staking; validator → walidator; mining → mining",
    "listing → notowanie; request → zgłoszenie; alert → alert",
    "cabinet (user area) → panel; business cabinet → panel firmy; account → konto",
    "point (physical place accepting crypto) → miejsce",
    "merchant → sprzedawca; navigator (map of places) → nawigator",
    "sign in → logowanie; sign up / register → rejestracja; settings → ustawienia",
    "compliance case → sprawa; queue → kolejka; checklist → lista kontrolna",
    "product passport → paszport produktu; offer → oferta; shelf (sales warehouse) → półka",
    "stock (quantity on hand) → stan magazynowy; batch → partia; recall → wycofanie partii",
    "class (lesson) → zajęcia; pass (prepaid visits) → karnet; booking (of a resource) → rezerwacja",
    "specialist → specjalista; service order → zlecenie; acceptance act → protokół odbioru",
    "customer → kupujący; conversation / thread → rozmowa; receipt → paragon",
    "cashback → cashback; loyalty → lojalność; referral → polecenie",
    "terms of sale (company document) → zasady sprzedaży; clause → punkt",
    "branded QR → firmowy kod QR; mark (in the middle of a QR) → znak",
    "data export (own personal data) → pobranie danych; delete account → usunięcie konta",
    "Address the user informally with 'Ty' forms (Twoje konto), the register common on Polish product UIs.",
  ].join("\n"),
  it: [
    "Trientes — brand name, never translate.",
    "coin → moneta; token → token; blockchain → blockchain; wallet → portafoglio",
    "exchange (trading venue) → exchange; swap → scambio; DEX → DEX",
    "watchlist → preferiti; market cap → capitalizzazione di mercato",
    "circulating supply → offerta circolante; total supply → offerta totale",
    "fee → commissione; gas → gas; block → blocco; finality → finalità",
    "staking → staking; validator → validatore; mining → mining",
    "listing → quotazione; request → richiesta; alert → avviso",
    "cabinet (user area) → area personale; business cabinet → area aziendale; account → account",
    "point (physical place accepting crypto) → luogo",
    "merchant → venditore; navigator (map of places) → navigatore",
    "sign in → accedi; sign up / register → registrati; settings → impostazioni",
    "compliance case → pratica; queue → coda; checklist → lista di controllo",
    "product passport → passaporto del prodotto; offer → offerta; shelf (sales warehouse) → scaffale",
    "stock (quantity on hand) → giacenza; batch → lotto; recall → ritiro del lotto",
    "class (lesson) → lezione; pass (prepaid visits) → abbonamento; booking (of a resource) → prenotazione",
    "specialist → specialista; service order → incarico; acceptance act → verbale di consegna",
    "customer → acquirente; conversation / thread → conversazione; receipt → scontrino",
    "cashback → cashback; loyalty → fedeltà; referral → segnalazione",
    "terms of sale (company document) → condizioni di vendita; clause → clausola",
    "branded QR → QR personalizzato; mark (in the middle of a QR) → simbolo",
    "data export (own personal data) → esportazione dei dati; delete account → eliminazione dell'account",
    "Address the user informally with 'tu' forms (il tuo account), the register common on Italian product UIs.",
  ].join("\n"),
};

/**
 * Второй прогон по уже переведённому файлу: машинный перевод смешивает формы
 * повелительного наклонения («Spremi profil») и инфинитива («Spremiti profil»),
 * а в интерфейсе подписи кнопок должны быть в одной форме. Правится только то,
 * что начинается с глагола в инфинитиве, — остальное модель обязана вернуть как
 * есть (под фильтр попадают и существительные вроде «Vijesti»).
 */
const RESTYLE: Record<string, { match: RegExp; instruction: string }> = {
  hr: {
    // Инфинитив («Spremiti profil») и повелительное единственного числа
    // («Spremi profil»): и то и другое приводим к «вы»-форме, которой уже
    // написана вся проза файла. Второй список — закрытый перечень глаголов,
    // потому что по виду слова единственное число не угадывается.
    match: new RegExp(
      "^(?:[A-ZČĆŠŽĐ][a-zčćšžđ]{2,}(?:ti|ći)\\b" +
        "|(?:Dodaj|Spremi|Odaberi|Pretraži|Očisti|Pošalji|Prijavi|Odjavi|Uredi|Izbriši|Obriši" +
        "|Potvrdi|Otkaži|Nastavi|Kopiraj|Prikaži|Sakrij|Zatraži|Pokušaj|Učitaj|Pregledaj|Odobri" +
        "|Odbij|Vrati|Isključi|Uključi|Preuzmi|Otvori|Zatvori|Promijeni|Postavi|Poveži|Ukloni" +
        "|Registriraj|Stvori|Usporedi|Prati|Unesi|Napiši|Pozovi|Primijeni|Poništi|Moderiraj" +
        "|Upravljaj|Pronađi|Pokaži|Isprobaj|Plati|Kreiraj|Dovrši|Zamijeni|Pauziraj)\\b)",
    ),
    instruction: [
      "These are Croatian UI strings (button labels, hints, section subtitles).",
      "If a string is an action addressed to the user written in the infinitive",
      '("Spremiti profil") or in the 2nd-person-singular imperative ("Spremi profil"),',
      'rewrite it in the 2nd-person-plural imperative ("Spremite profil") — the whole',
      "product speaks to the user as 'vi', so every label must match.",
      'If the string is NOT such an action (a noun like "Vijesti", an adjective, a label,',
      "or already 2nd-person-plural), return it completely unchanged.",
      "Change nothing else: no wording, no punctuation, no placeholders.",
      "Output JSON only: same keys, final values.",
    ].join(" "),
  },
};

const BATCH = 40;
const CONCURRENCY = 4;
/**
 * Модель OpenAI. 11 декабря 2026 прогон встал на `404 The model gpt-5 has been
 * deprecated` — служба сняла её с обслуживания, и все батчи падали; переводы догнал
 * запасной путь (`TRANSLATE_ENGINE=gemini`, слайс BQ). Имя снова живое и проверено
 * списком `/v1/models`, но запасной путь остаётся: чужая служба вправе снять модель
 * и в следующий раз.
 */
const MODEL = process.env.TRANSLATE_MODEL ?? "gpt-5.1";
const GEMINI_MODEL = process.env.TRANSLATE_GEMINI_MODEL ?? "gemini-3.6-flash";

/**
 * Служб перевода две, и это не удобство, а защита от того, что уже случилось:
 * 20 ноября на ключе OpenAI кончились деньги посреди прогона, пять языков
 * остались английскими, и правка английского файла молча вышла на сайт на
 * чужом языке — ровно та болезнь, от которой прогон и заведён.
 *
 * Поэтому отказ по деньгам — не сбой батча, а смена службы: прогон
 * переключается на Gemini и доходит до конца. Решение одно на весь прогон
 * (переключились — не возвращаемся): иначе каждый батч платил бы за
 * собственный отказ. Явный выбор — `TRANSLATE_ENGINE=openai|gemini`.
 */
type Engine = "openai" | "gemini";

function initialEngine(): Engine {
  const forced = process.env.TRANSLATE_ENGINE;
  if (forced === "openai" || forced === "gemini") return forced;
  if (!process.env.OPENAI_API_KEY && process.env.GEMINI_API_KEY) return "gemini";
  return "openai";
}

let engine: Engine = initialEngine();

/** Кончившиеся деньги и исчерпанная частота — разные беды: вторую переживает повтор. */
function isCreditExhausted(e: unknown): boolean {
  const text = String(e);
  return (
    /credit_balance_exhausted|insufficient_quota|no credits remaining|billing_hard_limit/i.test(
      text,
    ) || /exceeded your current quota/i.test(text)
  );
}

function flatten(node: Node, prefix: string, out: [string, string][]): void {
  if (typeof node === "string") {
    out.push([prefix, node]);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => flatten(item, `${prefix}[${i}]`, out));
    return;
  }
  for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
}

/** Собирает дерево обратно по форме английского файла: форму задаёт источник. */
function rebuild(enNode: Node, prefix: string, translated: Map<string, string>): Node {
  if (typeof enNode === "string") return translated.get(prefix) ?? enNode;
  if (Array.isArray(enNode)) {
    return enNode.map((item, i) => rebuild(item, `${prefix}[${i}]`, translated) as string);
  }
  const out: Tree = {};
  for (const [k, v] of Object.entries(enNode)) {
    out[k] = rebuild(v, prefix ? `${prefix}.${k}` : k, translated);
  }
  return out;
}

/** Плейсхолдеры `{count}` — контракт с кодом: потеря любого ломает рендер. */
function placeholders(s: string): string[] {
  return (s.match(/\{[^}]+\}/g) ?? []).sort();
}

let openai: OpenAI | null = null;

function openaiClient(): OpenAI {
  if (!openai) openai = new OpenAI();
  return openai;
}

async function openaiJson(system: string, user: string): Promise<string> {
  const res = await openaiClient().chat.completions.create({
    model: MODEL,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_object" },
    // Перевод — не рассуждение: низкое усилие держит батч в разумных секундах,
    // а качество решает глоссарий в системном сообщении.
    reasoning_effort: "low",
  });
  return res.choices[0]?.message?.content ?? "{}";
}

async function geminiJson(system: string, user: string): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${key}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.2,
          // То же решение, что `reasoning_effort: "low"` у OpenAI.
          thinkingConfig: { thinkingLevel: "low" },
        },
      }),
      // Чужая служба без срока держит прогон столько, сколько молчит.
      signal: AbortSignal.timeout(120_000),
    },
  );
  const body = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(`gemini ${res.status}: ${body.error?.message ?? ""}`);
  return body.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
}

/** Единственная дверь наружу: охранники разбора и плейсхолдеров служат обеим службам. */
async function completeJson(system: string, user: string): Promise<string> {
  if (engine === "openai") {
    try {
      return await openaiJson(system, user);
    } catch (e) {
      if (!isCreditExhausted(e) || !process.env.GEMINI_API_KEY) throw e;
      if (engine === "openai") {
        console.log(`openai: кредиты кончились — дальше переводит ${GEMINI_MODEL}`);
      }
      engine = "gemini";
    }
  }
  return geminiJson(system, user);
}

async function translateBatch(
  entries: [string, string][],
  languageName: string,
  glossary: string,
): Promise<Map<string, string>> {
  const payload: Record<string, string> = {};
  for (const [k, v] of entries) payload[k] = v;

  const system = [
    `You translate UI strings of a cryptocurrency market website from English into ${languageName}.`,
    "",
    "Rules:",
    `- Translate only the VALUES. Keys are code identifiers — copy them verbatim.`,
    "- Keep every placeholder exactly as written, including braces: {count}, {name}, {symbol}.",
    "- Keep technical tokens untranslated: WebGL2, API, URL, CSV, JSON, RPC, SS58, KYB, OSM, Telegram, Google, GitHub, coin tickers (BTC, ETH).",
    "- Keep the string's role: a button label stays short, a hint stays a hint. Do not add or drop sentences.",
    "- No trailing punctuation that the source does not have.",
    "- Output JSON only: the same keys, translated values.",
    "",
    "Glossary (use these equivalents consistently):",
    glossary,
  ].join("\n");

  const raw = await completeJson(system, JSON.stringify(payload, null, 1));
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const out = new Map<string, string>();
  for (const [k, v] of entries) {
    const got = parsed[k];
    if (typeof got !== "string" || !got.trim()) continue;
    // Расхождение по плейсхолдерам — брак: лучше оставить английский,
    // чем отдать в рендер строку, где пропал {count}.
    if (placeholders(got).join("|") !== placeholders(v).join("|")) continue;
    out.set(k, got.trim());
  }
  return out;
}

async function restyleBatch(
  entries: [string, string][],
  instruction: string,
): Promise<Map<string, string>> {
  const payload: Record<string, string> = {};
  for (const [k, v] of entries) payload[k] = v;
  const raw = await completeJson(instruction, JSON.stringify(payload, null, 1));
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const out = new Map<string, string>();
  for (const [k, v] of entries) {
    const got = parsed[k];
    if (typeof got !== "string" || !got.trim()) continue;
    if (placeholders(got).join("|") !== placeholders(v).join("|")) continue;
    out.set(k, got.trim());
  }
  return out;
}

async function restyle(locale: string): Promise<void> {
  const rule = RESTYLE[locale];
  if (!rule) {
    console.error(`no restyle rule for ${locale}`);
    process.exit(1);
  }
  const dir = path.join(process.cwd(), "messages");
  const target = path.join(dir, `${locale}.json`);
  const tree = JSON.parse(readFileSync(target, "utf8")) as Tree;
  const flat: [string, string][] = [];
  flatten(tree, "", flat);
  const suspects = flat.filter(([, v]) => rule.match.test(v));
  console.log(`${locale}: ${suspects.length} of ${flat.length} strings look like infinitive labels`);

  const fixed = new Map(flat);
  let changed = 0;
  for (let i = 0; i < suspects.length; i += BATCH) {
    const batch = suspects.slice(i, i + BATCH);
    const got = await restyleBatch(batch, rule.instruction);
    for (const [k, v] of got) {
      if (v !== fixed.get(k)) changed++;
      fixed.set(k, v);
    }
    console.log(`  batch ${Math.floor(i / BATCH) + 1}: ${got.size}/${batch.length}`);
  }
  const en = JSON.parse(readFileSync(path.join(dir, "en.json"), "utf8")) as Tree;
  writeFileSync(target, `${JSON.stringify(rebuild(en, "", fixed), null, 2)}\n`);
  console.log(`rewrote ${target}: ${changed} strings restyled`);
}

/**
 * Все локали разом (`--all`, он же `npm run i18n`).
 *
 * Правка в `messages/en.json` без такого прогона выходит на сайт по-английски:
 * загрузчик подмешивает английский как базу, поэтому пропущенный ключ не падает,
 * а тихо показывается не на том языке. Прогон идемпотентный — уже переведённые
 * ключи не переспрашиваются, — поэтому звать его можно после любой правки.
 * Список языков один и тот же: `SUPPORTED_LOCALES` без английского.
 */
async function translateAll(flags: string[]): Promise<void> {
  const locales = SUPPORTED_LOCALES.filter((l) => l !== "en");
  for (const locale of locales) {
    console.log(`\n── ${locale} ──`);
    await translateOne(locale, flags);
  }
}

async function main() {
  const [locale, ...flags] = process.argv.slice(2);
  if (locale === "--all") {
    await translateAll(flags);
    return;
  }
  if (!locale) {
    console.error("usage: npx tsx scripts/translate-messages.ts <locale|--all> [--force] [--dump]");
    process.exit(1);
  }
  await translateOne(locale, flags);
}

async function translateOne(locale: string, flags: string[]) {
  if (flags.includes("--restyle")) {
    await restyle(locale);
    return;
  }
  const force = flags.includes("--force");
  const dump = flags.includes("--dump");
  const languageName = LANGUAGE_NAMES[locale];
  if (!languageName) {
    console.error(`unknown locale ${locale}: add it to LANGUAGE_NAMES first`);
    process.exit(1);
  }

  const dir = path.join(process.cwd(), "messages");
  const en = JSON.parse(readFileSync(path.join(dir, "en.json"), "utf8")) as Tree;
  const target = path.join(dir, `${locale}.json`);
  const existing: Tree =
    existsSync(target) && !force ? (JSON.parse(readFileSync(target, "utf8")) as Tree) : {};

  const enFlat: [string, string][] = [];
  flatten(en, "", enFlat);
  const oldFlat: [string, string][] = [];
  flatten(existing, "", oldFlat);
  const done = new Map(oldFlat);

  // Ключ считается переведённым, только если он есть в старом файле и не равен
  // английскому: равное значение означает, что прошлый прогон его не осилил.
  const todo = enFlat.filter(([k, v]) => {
    const prev = done.get(k);
    return !(typeof prev === "string" && prev.trim() && prev !== v);
  });

  console.log(`en: ${enFlat.length} strings; already translated: ${enFlat.length - todo.length}; to do: ${todo.length}`);
  if (dump) {
    for (const [k, v] of todo.slice(0, 60)) console.log(`  ${k} = ${v.slice(0, 70)}`);
    return;
  }
  if (!todo.length) {
    console.log("nothing to do");
    return;
  }

  const batches: [string, string][][] = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));

  const glossary = GLOSSARY[locale] ?? "(none)";
  const translated = new Map<string, string>(
    // Старые переводы переживают прогон: пересчитываем только то, что в todo.
    oldFlat.filter(([k]) => !todo.some(([t]) => t === k)),
  );

  let nextBatch = 0;
  let failedBatches = 0;
  async function worker(id: number) {
    while (true) {
      const index = nextBatch++;
      if (index >= batches.length) return;
      const batch = batches[index];
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const got = await translateBatch(batch, languageName, glossary);
          for (const [k, v] of got) translated.set(k, v);
          console.log(`[w${id}] batch ${index + 1}/${batches.length}: ${got.size}/${batch.length}`);
          break;
        } catch (e) {
          if (attempt === 3) {
            failedBatches++;
            console.error(`[w${id}] batch ${index + 1} failed: ${String(e).slice(0, 160)}`);
          } else {
            await new Promise((r) => setTimeout(r, 2000 * attempt));
          }
        }
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i + 1)));

  const tree = rebuild(en, "", translated) as Tree;
  writeFileSync(target, `${JSON.stringify(tree, null, 2)}\n`);

  const outFlat: [string, string][] = [];
  flatten(tree, "", outFlat);
  const untouched = outFlat.filter(([k, v]) => {
    const src = enFlat.find(([ek]) => ek === k)?.[1];
    return src === v;
  });
  console.log(`wrote ${target}: ${outFlat.length} strings, ${untouched.length} still English`);
  if (failedBatches) console.log(`failed batches: ${failedBatches} — rerun to fill the gaps`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
