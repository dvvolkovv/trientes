/**
 * Личный приём платежей (слайс IA) — короткая дорога из макета «Две дороги».
 *
 * Человек (физлицо или фирма, нам всё равно) подключает **свой** кошелёк и получает
 * ссылку, QR и виджет для своей кассы. Ни заявки предприятия, ни модерации, ни KYB:
 * деньги идут на его кошелёк мимо платформы, и проверять нам тут нечего — проверка в
 * этом проекте стоит не на деньгах, а на присутствии и обещаниях покупателю (витрина,
 * карта, подписчики, кэшбэк). Это и есть разница двух дорог, записанная кодом.
 *
 * Что переиспользуется у слайса CP целиком: разбор ввода парсером адресов
 * (`parsePayLinkInput`), единственный запрос к службе (`fetchPayLink`), код в названии
 * (`newPairingCode` / `bindMatches`), сборка адреса кнопки (`payHref`). Второй разбор
 * тех же данных разошёлся бы с первым — правило BI.
 *
 * Чем правило здесь **отличается** от правила предприятия, и почему:
 * - **отложенной на сутки смены нет.** У предприятия она защищает от подмены получателя
 *   денег в чужом кабинете, где владельцев и сотрудников много, а передачи владения
 *   одним действием нет. У человека кошелёк один и свой; задержка здесь означала бы
 *   «сутки не можешь поправить собственную ссылку».
 * - **отсутствие канала связи смену не запрещает.** У предприятия запрет честен: там
 *   смена обязана быть замеченной. Здесь запрет закрыл бы короткую дорогу тому, у кого
 *   нет ни Telegram, ни подтверждённой почты, — а это ровно тот человек, который пришёл
 *   «просто принимать платежи». Весть уходит, если канал есть.
 *
 * Что осталось **как у предприятия** и трогать нельзя: свежий вход (украденный cookie
 * живёт месяц, подтверждение личности — четверть часа) и код привязки (его выдаёт наша
 * страница, а вписать можно только в кабинете оплаты, где правка ссылки подписывается
 * кошельком). Эти двое закрывают и захват учётной записи, и «вставьте вот эту ссылку».
 */
import { prisma } from "@/lib/prisma";
import { readChannels } from "@/lib/pay-link/channels";
import { sendMessage } from "@/lib/pay-link/store";
import { FRESH_LOGIN_MS, type PayLinkRef } from "@/lib/pay-link/rules";
import { factorDenial, type FactorDenial, type FactorFacts } from "@/lib/pay-link/factor";
import type { PayLinkInfo } from "@/lib/pay-link/service";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/** Постоянный адрес страницы личного приёма платежей: без токенов, вход обязателен. */
export const personalPayPageUrl = (locale: string): string => `${SITE}/${locale}/cabinet/payments`;

export type PersonalPlanDenial =
  | "stale_login"
  | FactorDenial
  | "code_required"
  | "same_link"
  | "link_taken"
  | "change_pending";

export type PersonalPlan =
  | { kind: "install" }
  /** Новая ссылка того же магазина — кошелёк тот же, сразу. */
  | { kind: "replace" }
  /** Другой магазин — другой кошелёк: только через проверку (слайс IZ). */
  | { kind: "review" }
  | { kind: "deny"; reason: PersonalPlanDenial };

export type PersonalPlanInput = {
  current: PayLinkRef | null;
  next: PayLinkRef;
  now: Date;
  freshLoginAt: Date | null;
  /** Код привязки ссылки совпал с нашим (`bindMatches`). */
  codeOk: boolean;
  /** Номер подключён к другой учётной записи или предприятию (В-7). */
  takenElsewhere: boolean;
  /** Второй фактор в этом сеансе (слайс IZ). */
  factor: FactorFacts;
  /** Уже ждёт проверки просьба о смене кошелька. */
  pendingChange: boolean;
};

const within = (at: Date | null, ms: number, now: Date): boolean =>
  at !== null && now.getTime() - at.getTime() < ms;

/**
 * Код нужен **всегда**, а не только при смене магазина — отход от `codeRequired` слайса
 * CP, и он сознательный: там первая установка идёт сразу после регистрации предприятия,
 * которую уже прочёл человек из очереди, а здесь регистрации нет вовсе. Код — то
 * единственное, что связывает кошелёк в чужом кабинете с этой учётной записью.
 */
export function personalCodeRequired(): boolean {
  return true;
}

/**
 * Решение по просьбе. Порядок проверок — порядок, в котором человеку объясняют отказ:
 * сперва «войдите заново», потом «впишите код», и только потом разговор о самой ссылке.
 */
export function planPersonalPayLink(input: PersonalPlanInput): PersonalPlan {
  const { current, next, now } = input;
  if (!within(input.freshLoginAt, FRESH_LOGIN_MS, now)) return { kind: "deny", reason: "stale_login" };
  const factor = factorDenial(input.factor, now);
  if (factor) return { kind: "deny", reason: factor };
  if (personalCodeRequired() && !input.codeOk) return { kind: "deny", reason: "code_required" };
  // После кода — по той же причине, что у предприятия (`planPayLinkChange`).
  if (input.takenElsewhere) return { kind: "deny", reason: "link_taken" };
  if (current !== null && current.linkId === next.linkId) return { kind: "deny", reason: "same_link" };
  if (current === null) return { kind: "install" };
  // Тот же магазин — тот же кошелёк получателя: увести деньги этим нельзя (слайс IZ).
  if (current.merchantId === next.merchantId) return { kind: "replace" };
  if (input.pendingChange) return { kind: "deny", reason: "change_pending" };
  return { kind: "review" };
}

export type PersonalPayState = {
  link: {
    linkId: string;
    bindCode: string | null;
    merchantId: string;
    merchantName: string;
    title: string | null;
    unit: string;
    coinSymbol: string | null;
    amount: string | null;
    checkedAt: Date;
    disabledAt: Date | null;
    hiddenAt: Date | null;
    hiddenReason: string | null;
  } | null;
};

export async function readPersonalPayState(userId: string): Promise<PersonalPayState> {
  const row = await prisma.personalPayLink.findUnique({
    where: { userId },
    select: {
      linkId: true,
      bindCode: true,
      merchantId: true,
      merchantName: true,
      title: true,
      unit: true,
      coinSymbol: true,
      amount: true,
      checkedAt: true,
      disabledAt: true,
      hiddenAt: true,
      hiddenReason: true,
    },
  });
  return { link: row ?? null };
}

/**
 * Записать подтверждённую службой ссылку. Пишется **только то, что ответила служба**:
 * имени и названию из браузера веры нет (правило CP), поэтому `info` сюда приходит из
 * повторного запроса, а не из предпросмотра.
 */
export async function savePersonalLink(userId: string, linkId: string, info: PayLinkInfo): Promise<void> {
  const now = new Date();
  const data = {
    linkId,
    // Код привязки ложится вместе со ссылкой: его сверит суточная проверка (С-8).
    bindCode: info.bind,
    merchantId: info.merchantId,
    merchantName: info.merchant,
    title: info.title || null,
    unit: info.unit,
    coinSymbol: info.coinSymbol,
    amount: info.amount,
    checkedAt: now,
    disabledAt: null,
    hiddenAt: null,
    hiddenReason: null,
  };
  await prisma.personalPayLink.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
}

export async function removePersonalLink(userId: string): Promise<void> {
  await prisma.personalPayLink.deleteMany({ where: { userId } });
}

/**
 * Весть о том, что личную ссылку поставили или сменили. Канала нет — молчим: это не
 * запрет действия (разбор в шапке), а отсутствие адреса. Сбой отправки работу не роняет
 * (прецедент `ensureCase` в AN): строка уже записана, и потерянная весть дешевле отказа.
 */
export async function notifyPersonalLinkChanged(
  userId: string,
  kind: "install" | "replace",
  merchantName: string,
): Promise<void> {
  try {
    const channels = await readChannels(userId);
    if (channels.chatId === null && channels.email === null) return;
    // Весть собирает та же `sendMessage`, что у предприятия: заголовок и тело берутся
    // из переводов языка получателя, и второй сборки того же письма не заводим (BI).
    await sendMessage(channels, `personal.${kind}`, {
      merchant: merchantName,
      url: personalPayPageUrl(channels.locale),
    });
  } catch (err) {
    console.error("personal pay notify failed", err);
  }
}

/**
 * Код виджета для чужого сайта или кассы. Служба отдаёт `widget/v1.js` и читает атрибут
 * `data-trientes-link` — проверено живым запросом 21 декабря. Собираем строку **здесь**,
 * а не в разметке: это те же три строки на всех языках, и вторая сборка разошлась бы.
 */
export function widgetSnippet(linkId: string, label: string): string {
  return [
    `<script src="https://pay.trientes.com/widget/v1.js"></script>`,
    `<button data-trientes-link="${linkId}">${label}</button>`,
  ].join("\n");
}
