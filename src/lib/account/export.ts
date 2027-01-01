/**
 * Выгрузка своих данных (слайс FG, ТЗ 13А.4 и раздел 13).
 *
 * Формат — JSON: сведения вложенные, и CSV отчётности (CL) тут не годится. Файл не
 * кладётся на диск: он живёт одну секунду и отдаётся потоком своему сеансу.
 *
 * **Строка выгружается целиком, а секреты вычёркиваются по правилу имени.** Это
 * обратное обычному `select`: перечисли поля руками — и новое личное поле не попадёт в
 * файл молча, то есть выгрузка начнёт врать о полноте. Так, наоборот, новое поле
 * выходит само, а новый секрет (`*Hash`, `*Token`, `*Secret`) отсекается по имени.
 * Чужие люди вычёркиваются там, где у строки две стороны (`drop`).
 */
import { lifePhotoUrl } from "@/lib/life/files";
import { Prisma } from "@prisma/client";
import type { ReferralLink, ServiceOrder } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { homeworkView } from "@/lib/classes/homework";
import { PERSONAL_SURFACE } from "@/lib/account/surface";
import { chatMediaUrl, parseProAttachments } from "@/lib/specialists/chat-media";
import { summarizeInstructor } from "@/lib/reviews/rules";

/** Потолок строк на область. Усечение называется в самом файле, а не обрезается молча. */
export const EXPORT_LIMIT = 1000;

/** Имена, которые не выгружаются никогда: это средства доступа, а не сведения. */
const SECRET_KEY = /(hash|token|secret|p256dh|signature|passwordhash)/i;

/** Ключи, которые у этой строки указывают на другого человека. */
type Drop = readonly string[];

export type MyDataSection = { rows: unknown[]; count: number; truncated: boolean };
export type MyData = {
  about: {
    generatedAt: string;
    note: string;
    limitPerSection: number;
  };
  sections: Record<string, MyDataSection>;
  skipped: Record<string, string>;
};

/**
 * Вычеркнуть из строки секреты и чужих людей. Вынесена наружу затем, что это и есть
 * правило полноты выгрузки, и его проверяет граница-тест.
 */
export function scrubForExport(row: unknown, drop: Drop = []): unknown {
  return scrub(row, drop);
}

function scrub(row: unknown, drop: Drop): unknown {
  if (row === null || typeof row !== "object") return row;
  if (Array.isArray(row)) return row.map((r) => scrub(r, drop));
  if (row instanceof Date) return row.toISOString();
  // Денежное число Prisma сериализуется внутренним видом (`{"s":1,"e":0,"d":[9]}`) — в
  // файле это не прочитать ни глазом, ни машиной. Отдаём строкой: точность денег
  // двоичным `number` не передать (та же причина, по которой в базе `Decimal`).
  if (Prisma.Decimal.isDecimal(row)) return row.toString();
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) continue;
    if (drop.includes(key)) continue;
    out[key] = scrub(value, drop);
  }
  return out;
}

function section<T extends object>(rows: readonly T[], drop: readonly (keyof T & string)[] = []): MyDataSection {
  const truncated = rows.length > EXPORT_LIMIT;
  const kept = truncated ? rows.slice(0, EXPORT_LIMIT) : rows;
  return { rows: kept.map((r) => scrub(r, drop)), count: kept.length, truncated };
}

const take = EXPORT_LIMIT + 1;

/**
 * Всё, что мы знаем о человеке и что принадлежит ему.
 *
 * Правило отбора — в реестре `PERSONAL_SURFACE`: его собственное и полученное им как
 * покупателем. Авторство в хозяйственных журналах предприятий не выгружается: там
 * сведения предприятия, а человек в них подпись.
 */
export async function collectMyData(userId: string, now: Date): Promise<MyData> {
  const mine = { where: { userId }, take } as const;

  const [
    user,
    accounts,
    sessions,
    loginAttempts,
    pushSubscriptions,
    interests,
    coins,
    exchanges,
    cards,
    ratings,
    priceAlerts,
    geoAlerts,
    purchases,
    returnRequests,
    shopOrders,
    bookings,
    waitlist,
    passes,
    giftsGiven,
    giftsReceived,
    courses,
    reviews,
    questions,
    answers,
    follows,
    notifications,
    promoDeliveries,
    customerThreads,
    customerMessages,
    priceRequests,
    minis,
    specialist,
    specialistServices,
    person,
    specialistDocuments,
    dossierAccesses,
    dossierViews,
    specialistThreads,
    specialistMessages,
    companyOffers,
    companyOfferMessages,
    serviceOrders,
    referralsMade,
    referralsTaken,
    coinRequests,
    cardClaims,
    productClaims,
    productReports,
    pointReports,
    mediaClaims,
    exchangeRegistrations,
    fintechs,
    cases,
    caseMessages,
    memberships,
    memberInvites,
    cardMemberships,
    productInvites,
    staffMember,
    staffGrants,
    employmentContracts,
    employmentTerminations,
    workEntries,
    selfEmployed,
    selfEmployedDocs,
    selfEmployedExpenses,
    personalPayLink,
    payoutChanges,
    certificates,
  ] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.account.findMany({ where: { userId }, take }),
    prisma.session.findMany({ where: { userId }, take }),
    prisma.loginAttempt.findMany({ where: { userId }, take, orderBy: { createdAt: "desc" } }),
    prisma.pushSubscription.findMany(mine),
    prisma.userInterest.findMany(mine),
    prisma.watchlist.findMany(mine),
    prisma.exchangeWatchlist.findMany(mine),
    prisma.cardWatchlist.findMany(mine),
    prisma.coinRating.findMany(mine),
    prisma.priceAlert.findMany(mine),
    prisma.geoAlert.findMany(mine),
    prisma.sale.findMany({ where: { buyerUserId: userId }, take, include: { lines: true } }),
    // Заявки на возврат (слайс HN): он подал их сам — свои слова, причина и фото. Решение
    // продавца остаётся: оно адресовано ему.
    prisma.returnRequest.findMany({ where: { buyerUserId: userId }, take, orderBy: { requestedAt: "desc" } }),
    prisma.shopOrder.findMany({ where: { createdByUserId: userId }, take, orderBy: { createdAt: "desc" } }),
    prisma.classBooking.findMany(mine),
    prisma.classWaitlist.findMany(mine),
    prisma.pass.findMany({ where: { holderUserId: userId }, take }),
    // Подарки (слайс HR): что подарил и что принял — две стороны одного факта о нём.
    prisma.gift.findMany({ where: { giverUserId: userId }, take }),
    prisma.gift.findMany({ where: { acceptedByUserId: userId }, take }),
    prisma.courseAccess.findMany(mine),
    prisma.productReview.findMany(mine),
    prisma.productQuestion.findMany(mine),
    prisma.productQuestionAnswer.findMany(mine),
    prisma.companyFollow.findMany(mine),
    // Общий поток (слайс GH): всё, что платформа ему говорила, одним списком.
    prisma.userNotification.findMany({ ...mine, orderBy: { createdAt: "desc" } }),
    prisma.promoDelivery.findMany(mine),
    prisma.customerThread.findMany({ where: { customerUserId: userId }, take }),
    prisma.customerMessage.findMany({
      where: { thread: { customerUserId: userId } },
      take,
      orderBy: { createdAt: "asc" },
    }),
    prisma.priceRequest.findMany({ where: { buyerUserId: userId }, take }),
    prisma.miniPassport.findMany({ where: { authorUserId: userId }, take }),
    prisma.specialistProfile.findUnique({ where: { userId } }),
    prisma.specialistService.findMany({ where: { userId }, take, orderBy: { createdAt: "asc" } }),
    prisma.personProfile.findUnique({ where: { userId } }),
    prisma.specialistDocument.findMany(mine),
    prisma.dossierAccess.findMany({ where: { specialistUserId: userId }, take }),
    prisma.dossierView.findMany({ where: { access: { specialistUserId: userId } }, take }),
    prisma.specialistThread.findMany({
      where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
      take,
    }),
    prisma.specialistMessage.findMany({ where: { authorUserId: userId }, take }),
    // Предложения предприятий и разговор по ним (слайс GG): обращённые к нему слова
    // и его ответы. Реплики предприятия выгружаем целиком — организация не человек
    // (то же деление, что у нитки с магазином BQ).
    prisma.companyOffer.findMany({ where: { specialistUserId: userId }, take }),
    prisma.companyOfferMessage.findMany({
      where: { offer: { specialistUserId: userId } },
      take,
      orderBy: { createdAt: "asc" },
    }),
    prisma.serviceOrder.findMany({
      where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
      take,
      include: { quotes: true },
    }),
    // Рекомендации (слайс GI): свои ссылки и те, что закреплены за ним как за
    // покупателем, — два разных факта, и в файле они двумя разделами. Порядок здесь
    // обязан совпасть с порядком имён выше: живой прогон GI поймал сдвиг на одну
    // строку, из-за которого заказы услуг уезжали в раздел рекомендаций, а вырезание
    // чужой личности не срабатывало ни там, ни там. Теперь такой сдвиг не собирается —
    // `section()` принимает только поля самой строки.
    prisma.referralLink.findMany({ where: { recommenderUserId: userId }, take, orderBy: { createdAt: "asc" } }),
    prisma.referralLink.findMany({ where: { claimedByUserId: userId }, take, orderBy: { createdAt: "asc" } }),
    prisma.coinRequest.findMany(mine),
    prisma.coinCardClaim.findMany({ where: { claimantId: userId }, take }),
    prisma.productClaim.findMany(mine),
    prisma.productReport.findMany({ where: { reporterUserId: userId }, take }),
    prisma.pointReport.findMany({ where: { reporterUserId: userId }, take }),
    prisma.mediaClaim.findMany({ where: { reporterUserId: userId }, take }),
    prisma.registeredExchange.findMany({ where: { ownerUserId: userId }, take }),
    prisma.fintechCompany.findMany({ where: { ownerUserId: userId }, take }),
    prisma.complianceCase.findMany({ where: { applicantUserId: userId }, take }),
    prisma.caseMessage.findMany({ where: { authorId: userId }, take }),
    prisma.companyMember.findMany({
      where: { userId },
      take,
      include: { company: { select: { displayName: true } } },
    }),
    prisma.companyMemberInvite.findMany(mine),
    prisma.coinCardMember.findMany(mine),
    prisma.productMemberInvite.findMany(mine),
    prisma.staffMember.findUnique({ where: { userId } }),
    prisma.staffGrant.findMany(mine),
    // Трудовой договор и расставание (слайс HK): реестр обещал их выгрузку с первого дня,
    // а разделов в файле не было — поймано постройкой HL. Отметки рабочего времени (HL) —
    // его же часы, и Art. 15 даёт ему право их получить.
    prisma.employmentContract.findMany({ where: { userId }, take, orderBy: { createdAt: "asc" } }),
    prisma.employmentTermination.findMany({
      where: { contract: { userId } },
      take,
      orderBy: { submittedAt: "asc" },
    }),
    prisma.workEntry.findMany({ where: { userId }, take, orderBy: { day: "asc" } }),
    // Личная бухгалтерия (слайс HM): его собственные бумаги и расходы.
    prisma.selfEmployedAccount.findUnique({ where: { userId } }),
    prisma.selfEmployedDoc.findMany({
      where: { account: { userId } },
      take,
      orderBy: { issuedAt: "asc" },
      include: { order: { select: { number: true, title: true } } },
    }),
    prisma.selfEmployedExpense.findMany({
      where: { account: { userId } },
      take,
      orderBy: { day: "asc" },
      include: { order: { select: { number: true } } },
    }),
    // Личный приём платежей (слайс IA): номер ссылки и имя магазина — его настройка.
    prisma.personalPayLink.findUnique({ where: { userId } }),
    // Просьбы о смене кошелька (слайс IZ): он подал их сам. Снимок ответа службы (`info`)
    // несёт код привязки — это средство доступа, в файл не идёт.
    prisma.payoutChange.findMany({ where: { userId }, take, orderBy: { createdAt: "desc" } }),
    // Подарочные сертификаты (слайс IU), добавленные в кабинет: номинал, остаток и срок —
    // его деньги у магазина. Код в базе хеширован и в файл не идёт.
    prisma.giftCertificate.findMany({
      where: { holderUserId: userId },
      take,
      include: { redemptions: { select: { amount: true, createdAt: true, reversedAt: true } } },
    }),
  ]);
  // «Моя жизнь» (слайс JH): отдельными запросами, а не в общем списке — тот
  // позиционный, и сдвиг имён в нём уже однажды перепутал разделы (находка GI).
  // Фото — адресом, а не именем файла: имя в выгрузке ничего не открывает (решение FP).
  const lifeMarks = (await prisma.lifeMark.findMany({ where: { userId }, take, orderBy: { at: "asc" } })).map(
    ({ photoName, ...m }) => ({ ...m, photo: photoName ? lifePhotoUrl(m.id, photoName) : null }),
  );
  const lifeHidden = await prisma.lifeHidden.findMany({ where: { userId }, take });
  // Ключи входа (слайс LF): имя и даты. Открытый ключ и номер ключа — средства
  // доступа, а не сведения о человеке, в файл не идут.
  const passkeys = await prisma.passkey.findMany({
    where: { userId },
    take,
    select: { name: true, deviceType: true, backedUp: true, createdAt: true, lastUsedAt: true },
  });
  const lifeTrips = await prisma.lifeTrip.findMany({
    where: { userId },
    take,
    select: { title: true, fromDay: true, toDay: true, expiresAt: true, revokedAt: true, createdAt: true },
  });

  // Реплик второй стороны в нитке человек↔человек мы не выгружаем — её слова её, — но
  // молчать о них нельзя: иначе выгрузка читалась бы как разговор с самим собой. Поэтому
  // рядом с ниткой стоит **число** чужих реплик (правило BK: обрезанное называем вслух).
  const otherSideCounts = specialistThreads.length
    ? await prisma.specialistMessage.groupBy({
        by: ["threadId"],
        where: { threadId: { in: specialistThreads.map((t) => t.id) }, authorUserId: { not: userId } },
        _count: { _all: true },
      })
    : [];
  const otherSideByThread = new Map(otherSideCounts.map((c) => [c.threadId, c._count._all]));
  const threadsWithCounts = specialistThreads.map((t) => ({
    ...t,
    otherPartyMessageCount: otherSideByThread.get(t.id) ?? 0,
  }));

  // Оценки меня как преподавателя занятий (слайс FJ): это факт обо мне, и в выгрузку он
  // входит — но числами. Самих отзывов тут нет: слова принадлежат их авторам, и у них
  // своя выгрузка (та же причина, по которой чужие реплики остаются числом).
  const instructorRows = await prisma.productReview.findMany({
    where: { instructorUserId: userId, instructorStars: { not: null } },
    select: { instructorStars: true, hiddenAt: true, createdAt: true, companyId: true },
    take,
  });
  // Заметки студий обо мне как ученике (слайс FL). Входят в выгрузку: приватных от
  // самого человека данных о человеке не бывает (Art. 15), и преподавателю это сказано
  // на экране. Автор вырезан — чужая личность (приём `replyByUserId` в FJ).
  const studentNotes = await prisma.classStudentNote.findMany({
    where: { studentUserId: userId },
    take,
    orderBy: { updatedAt: "desc" },
  });
  // Кому из студий я открыл телефон и почту (слайс GZ). Это его согласие — выгружаем
  // целиком; кто именно просил, вырезано: чужая личность (приём `authorUserId` выше).
  const contactShares = await prisma.studentContactShare.findMany({
    where: { studentUserId: userId },
    take,
    orderBy: { updatedAt: "desc" },
  });

  // Домашние задания, заданные мне, и мои отметки «сделано» (слайс HS). Текст задания
  // входит целиком — это поручение обо мне; фото уходят **адресами**, как вложения
  // реплик ниже, а личность преподавателя вырезана (приём `replyByUserId` в FJ).
  const homeworkTasks = await prisma.classHomeworkTask.findMany({
    where: { studentUserId: userId },
    take,
    orderBy: { createdAt: "desc" },
    select: {
      doneAt: true,
      createdAt: true,
      homework: {
        select: { id: true, body: true, linkUrl: true, attachments: true, toGroup: true, createdAt: true },
      },
    },
  });
  const homeworkRows = homeworkTasks.map((t) => ({
    doneAt: t.doneAt,
    createdAt: t.createdAt,
    body: t.homework.body,
    linkUrl: t.homework.linkUrl,
    toGroup: t.homework.toGroup,
    photos: homeworkView(t.homework).photos,
  }));

  // Вложения своих реплик (слайс FP) уходят **адресами**, а не именами файлов: имя в
  // файле выгрузки ничего не открывает, а адрес человек откроет своим же сеансом.
  const messagesWithFiles = specialistMessages.map((m) => ({
    ...m,
    attachments: parseProAttachments(m.attachments).map((a) => ({
      url: chatMediaUrl(m.id, a.name),
      filename: a.filename,
      kind: a.kind,
      size: a.size,
      mime: a.mime,
      at: a.at,
    })),
  }));

  const instructorSummary = summarizeInstructor(instructorRows);
  const instructorRatings = instructorRows.length
    ? [
        {
          average: instructorSummary.average,
          votes: instructorSummary.count,
          ratings: instructorRows.map((r) => ({
            stars: r.instructorStars,
            companyId: r.companyId,
            at: r.createdAt,
            hidden: Boolean(r.hiddenAt),
          })),
        },
      ]
    : [];

  // Строка `User` — единственное место, где секрет лежит под именем без приставки:
  // `passwordHash` отсекается правилом, но назван здесь прямо, чтобы это было видно.
  const profile = user ? [user] : [];

  const sections: Record<string, MyDataSection> = {
    profile: section(profile),
    logins: section(accounts, ["access_token", "refresh_token", "id_token"]),
    sessions: section(sessions),
    passkeys: section(passkeys),
    loginAttempts: section(loginAttempts),
    // Ключи веб-push и адрес подписки — средства доступа, а не сведения о человеке:
    // с ними чужой может слать ему уведомления (то же деление, что `ownerKey` в FU и
    // хэши билетов в FG). Прежде здесь стояло поле `keys`, которого у модели нет вовсе,
    // то есть ключи уходили в файл — поймано, когда `section()` стал принимать только
    // поля самой строки (живой прогон GI).
    pushSubscriptions: section(pushSubscriptions, ["endpoint", "p256dh", "auth"]),
    interests: section(interests),
    watchlistCoins: section(coins),
    watchlistExchanges: section(exchanges),
    watchlistCards: section(cards),
    coinRatings: section(ratings),
    priceAlerts: section(priceAlerts),
    geoAlerts: section(geoAlerts),
    purchases: section(purchases),
    // `decidedById` вырезан: это чужая личность — кто из продавцов ответил (приём
    // `replyByUserId` в FJ). Сам ответ и его слова остаются: они адресованы ему.
    returnRequests: section(returnRequests, ["decidedById"]),
    // Заказы оплаты позиций (слайс FU): его покупка, сумма и состояние платежа.
    // Ключа владельца (`ownerKey`) тут нет — это средство доступа, а не сведения.
    shopOrders: section(
      shopOrders.map(({ ownerKey: _ownerKey, ipHash: _ipHash, ...rest }) => rest),
    ),
    // `markedById` и `paidById` вырезаны: это чужая личность — кто отметил приход и кто
    // принял наличные (приём `replyByUserId` в FJ). Свой способ оплаты, сумма и штамп
    // остаются: это его покупка.
    classBookings: section(bookings, ["markedById", "paidById"]),
    classWaitlist: section(waitlist),
    passes: section(passes),
    /** Мои подарочные сертификаты; код — средство доступа, а не сведение. */
    giftCertificates: section(certificates, ["codeHash", "issuedById", "cancelledById", "issuedToEmail"]),
    /** Подарки, которые я отправил; личность получателя вырезана. */
    giftsGiven: section(giftsGiven, ["recipientUserId", "acceptedByUserId", "tokenHash"]),
    /** Подарки, которые я принял; личность дарителя вырезана. */
    giftsReceived: section(giftsReceived, ["giverUserId", "recipientUserId", "tokenHash"]),
    courseAccess: section(courses),
    // `instructorUserId` вырезан: это чужая личность (как `replyByUserId`), а свою
    // оценку преподавателя человек видит рядом числом `instructorStars`.
    productReviews: section(reviews, ["replyByUserId", "hiddenById", "reportedById", "instructorUserId"]),
    /** Оценки, поставленные мне как преподавателю занятий (слайс FJ). */
    classRatingsAboutMe: section(instructorRatings),
    /** Заметки студий обо мне как ученике (слайс FL) — без автора. */
    teacherNotesAboutMe: section(studentNotes, ["authorUserId"]),
    /** Домашние задания, заданные мне, и мои отметки «сделано» (слайс HS). */
    homeworkAssignedToMe: section(homeworkRows),
    /** Кому из студий открыты мои телефон и почта (слайс GZ). */
    studioContactShares: section(contactShares, ["requestedById"]),
    productQuestions: section(questions, ["hiddenById"]),
    questionAnswers: section(answers, ["hiddenById"]),
    companyFollows: section(follows),
    notifications: section(notifications),
    promoDeliveries: section(promoDeliveries),
    storeThreads: section(customerThreads),
    storeMessages: section(customerMessages, ["authorUserId"]),
    priceRequests: section(priceRequests, ["decidedById", "createdById"]),
    miniPassports: section(minis, ["suspendedById"]),
    specialistProfile: section(specialist ? [specialist] : []),
    // Направления услуг (слайс GF): он завёл их о себе сам — выгружаем целиком.
    specialistServices: section(specialistServices),
    personProfile: section(person ? [person] : []),
    lifeMarks: section(lifeMarks),
    lifeHidden: section(lifeHidden),
    lifeTrips: section(lifeTrips),
    specialistDocuments: section(specialistDocuments),
    dossierAccesses: section(dossierAccesses, ["requestedById"]),
    // Журнал просмотров моего досье: кто смотрел — сотрудник другого предприятия, и
    // его личность его. Остаётся предприятие и время (ровно то, что видно в кабинете).
    dossierViews: section(dossierViews, ["viewerUserId"]),
    specialistThreads: section(threadsWithCounts, ["specialistUserId", "customerUserId"]),
    companyOffers: section(companyOffers, ["specialistUserId", "sentById"]),
    companyOfferMessages: section(companyOfferMessages, ["authorUserId"]),
    // В нитке человек↔человек выгружаются **свои** реплики: слова второй стороны её.
    specialistMessages: section(messagesWithFiles),
    serviceOrders: section<ServiceOrder>(serviceOrders, ["specialistUserId", "customerUserId"]),
    // Свои ссылки целиком; у чужой закреплённой вырезан рекомендатель — чужая личность
    // его (приём `replyByUserId` в FJ).
    //
    // Вид строки назван **явно**: список выше позиционный, и сдвиг на одну строку уже
    // случался (живой прогон GI — заказы услуг уехали в раздел рекомендаций). С явным
    // видом такой сдвиг не собирается.
    referralsMade: section<ReferralLink>(referralsMade, ["claimedByUserId"]),
    referralsTaken: section<ReferralLink>(referralsTaken, ["recommenderUserId"]),
    coinRequests: section(coinRequests),
    coinCardClaims: section(cardClaims),
    productClaims: section(productClaims, ["decidedById"]),
    productReports: section(productReports),
    pointReports: section(pointReports, ["reporterIpHash"]),
    mediaClaims: section(mediaClaims, ["decidedById"]),
    // У заявки биржи проверяющего в данных нет вовсе — вырезать нечего. Прежде здесь
    // стояло несуществующее поле `reviewerId`: такие мёртвые вырезания тоже поймал
    // типизированный `section()`.
    exchangeRegistrations: section(exchangeRegistrations),
    fintechRecords: section(fintechs, ["reviewedById"]),
    complianceCases: section(cases, ["assigneeId", "reviewedById", "approvedById"]),
    caseMessages: section(caseMessages, ["authorId"]),
    companyMemberships: section(memberships, ["invitedById"]),
    companyInvitesReceived: section(memberInvites, ["invitedById"]),
    coinCardMemberships: section(cardMemberships),
    productInvitesReceived: section(productInvites, ["invitedById"]),
    staffMember: section(staffMember ? [staffMember] : [], ["invitedById", "revokedById"]),
    staffGrants: section(staffGrants, ["grantedById"]),
    // Договор о нём самом: должность, ставка, график, даты. Вторая сторона — предприятие,
    // а не человек, поэтому вырезаются только те, кто ставил подписи от его имени.
    employmentContracts: section(employmentContracts, ["sentById", "signedByCompanyId"]),
    employmentTerminations: section(employmentTerminations, ["submittedById", "decidedById"]),
    /** Мои отметки рабочего времени (слайс HL) — без автора отметки: это чужая личность. */
    workEntries: section(workEntries, ["authorId"]),
    /** Личная бухгалтерия (слайс HM): настройка, бумаги и расходы — всё о нём самом. */
    selfEmployed: section(selfEmployed ? [selfEmployed] : []),
    selfEmployedDocs: section(selfEmployedDocs),
    selfEmployedExpenses: section(selfEmployedExpenses),
    personalPayLink: section(personalPayLink ? [personalPayLink] : []),
    payoutChanges: section(payoutChanges, ["info"]),
  };

  const skipped: Record<string, string> = {};
  for (const [model, entry] of Object.entries(PERSONAL_SURFACE)) {
    if (!entry.included) skipped[model] = entry.why;
  }

  return {
    about: {
      generatedAt: now.toISOString(),
      note:
        "Personal data export from trientes.org. Secrets (password hash, session and " +
        "ticket tokens, recovery codes) are never included. Rows authored by you inside " +
        "company or platform journals belong to those organisations and are listed under " +
        "\"skipped\" with a reason. Files (avatar, photos, documents) are referenced by " +
        "URL, not embedded.",
      limitPerSection: EXPORT_LIMIT,
    },
    sections,
    skipped,
  };
}

/** Имя файла: дата и имя входа — чтобы две выгрузки не слились в одну. */
export function exportFileName(username: string | null, now: Date): string {
  const day = now.toISOString().slice(0, 10);
  const who = (username ?? "account").replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "account";
  return `trientes-my-data-${who}-${day}.json`;
}
