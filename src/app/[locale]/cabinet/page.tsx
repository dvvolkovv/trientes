import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { countPendingCompanyInvites } from "@/lib/cabinet/company-invites";
import { countMyProductInvites } from "@/lib/products/member-read";
import { isStaffRole, type ViewerRole } from "@/lib/authz/policy";
import { countLiveLinks } from "@/lib/referrals/store";
import { countAdvisorClients } from "@/lib/accounting/clients";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { readViewerSectionColors } from "@/lib/admin-appearance";
import { sectionColorHex } from "@/lib/section-colors";
import {
  cabinetColorKey,
  cabinetContextKey,
  cabinetContexts,
  cabinetGroupKey,
  cabinetGroups,
  parseCabinetContext,
  splitClientHub,
  type CabinetCounter,
  type CabinetGroup,
  type CabinetTileDef,
} from "@/lib/cabinet/personal-nav";
import { CabinetTile, TILE_GRID } from "@/components/cabinet/cabinet-tile";
import { helpKeyForPersonalTile } from "@/lib/help/registry";
import { CabinetHashRedirect } from "@/components/cabinet/hash-redirect";
import { InstallApp } from "@/components/install-app";
import { cardProgress } from "@/lib/person/card-steps";
import {
  ADMIN_BUTTON_SECONDARY,
  ADMIN_COLUMN,
  ADMIN_PILL,
  ADMIN_TAB,
  ADMIN_TAB_STRIP,
  adminChoiceLook,
} from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * Хаб личного кабинета (слайс BS): в шапке профиль, всё остальное — плитками.
 *
 * Числа считаются отдельными `count`, а не вызовом выборок секций: хабу нужно
 * число, а не строки, и прежняя страница из тринадцати секций грузила заявки,
 * предприятия, карточки, биржи и 250 монет даже тому, кто зашёл сменить валюту.
 */
export default async function CabinetPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale);
  const t = await getTranslations();
  const tHelp = await getTranslations("help");
  const colors = await readViewerSectionColors();
  const isStaff = isStaffRole(user.role as ViewerRole);
  const userId = user.id;

  const [feedUnread, feedTotal, cases, companies, coins, exchanges, messages, unread, subscriptions, priceAlerts, geoAlerts, receipts, proChats, orders, classes, passes, courses, minis, companyInvites, productInvites, priceRequests, offers, offerUnread, referrals, support, selfEmployedDocs, advisorClients, certificates] =
    await Promise.all([
      // Общий поток (слайс GH): число на плитке — непрочитанное, значок — оно же.
      prisma.userNotification.count({ where: { userId, readAt: null } }),
      prisma.userNotification.count({ where: { userId } }),
      prisma.complianceCase.count({ where: { applicantUserId: userId } }),
      prisma.companyMember.count({ where: { userId } }),
      prisma.coinCard.count({ where: { members: { some: { userId } } } }),
      prisma.registeredExchange.count({ where: { ownerUserId: userId } }),
      prisma.customerThread.count({ where: { customerUserId: userId } }),
      // Непрочитанное считается по стороне (правило BQ): нитка, в которой
      // последнее сообщение пришло позже, чем покупатель её открывал.
      prisma.customerThread.count({
        where: {
          customerUserId: userId,
          OR: [
            { customerReadAt: null },
            { lastMessageAt: { gt: prisma.customerThread.fields.customerReadAt } },
          ],
        },
      }),
      prisma.companyFollow.count({ where: { userId } }),
      prisma.priceAlert.count({ where: { userId } }),
      prisma.geoAlert.count({ where: { userId } }),
      prisma.sale.count({ where: { buyerUserId: userId } }),
      // Разговоры по услугам (слайс DB): обе стороны одной ниткой, поэтому
      // считается членство в нитке, а не роль в ней.
      prisma.specialistThread.count({
        where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
      }),
      // Заказы услуг (слайс DE): обе стороны одним списком, как и разговоры.
      prisma.serviceOrder.count({
        where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
      }),
      // Записи на занятия (слайс DI): свои, включая прошедшие — это история человека.
      prisma.classBooking.count({ where: { userId } }),
      // Абонементы (слайс DJ): активированные на этого человека, включая исчерпанные —
      // карточка остаётся его историей, как и запись на занятие.
      prisma.pass.count({ where: { holderUserId: userId } }),
      // Видеокурсы (слайс EC): считаем все выданные доступы, включая истёкшие — человек
      // должен понимать, что с ними стало, а не искать пропавшую покупку.
      prisma.courseAccess.count({ where: { userId } }),
      // Мини-паспорта частного лица (слайс DN): свои объявления, включая истёкшие —
      // это история человека, а не только то, что сейчас на карте.
      prisma.miniPassport.count({ where: { authorUserId: userId } }),
      // Приглашения в команду ждут ответа (слайс DD): значок на плитке, иначе
      // человек узнает о приглашении только из письма, а письмо теряется.
      countPendingCompanyInvites(userId),
      // Приглашения в участники паспорта (слайс ED): то же, что приглашения в команду, —
      // без значка человек узнал бы о них только из письма.
      countMyProductInvites(userId),
      // Заявки о цене (слайс ER): свои, включая решённые — согласованная цена это
      // документ со сроком, и человек должен её найти.
      prisma.priceRequest.count({ where: { kind: "RETAIL", buyerUserId: userId } }),
      // Предложения компаний (слайс GG): все, включая отклонённые — человек
      // вправе увидеть, кто ему писал и что он ответил.
      prisma.companyOffer.count({ where: { specialistUserId: userId } }),
      // Непрочитанное — по стороне (правило BQ/AO). Отклонённое в значок не идёт:
      // решение принято, и звать человека обратно незачем.
      prisma.companyOffer.count({
        where: {
          specialistUserId: userId,
          status: { not: "DECLINED" },
          OR: [
            { personReadAt: null },
            { lastMessageAt: { gt: prisma.companyOffer.fields.personReadAt } },
          ],
        },
      }),
      // Рекомендации (слайс GI): живые ссылки и покупки, по которым обещание ещё не
      // погашено. Сгоревшая ссылка в значок не идёт — с ней делать нечего.
      countLiveLinks(userId),
      // Обращения в поддержку (слайс GY): считаем открытые. Закрытое в значок не идёт —
      // ответ прочитан, и звать человека обратно незачем (правило BQ о значке).
      prisma.supportTicket.count({ where: { userId, closedAt: null } }),
      // Бумаги личной бухгалтерии (слайс HM): выставленные счета и чеки. Отменённый
      // документ в значок не идёт — он уже не обещание и не доход (правило CK).
      prisma.selfEmployedDoc.count({ where: { account: { userId }, cancelledAt: null } }),
      // Клиентские компании налогового консультанта (слайс HO): чужие предприятия, где у
      // человека есть право `tax`. Считается без профилей стран и закрытых месяцев —
      // плитка рисуется на каждом показе хаба (дефект производительности AD).
      countAdvisorClients(userId),
      // Подарочные сертификаты (слайс IU): все добавленные, включая потраченные — это
      // история владельца, как абонементы.
      prisma.giftCertificate.count({ where: { holderUserId: userId } }),
    ]);

  // Контекст специалиста появляется вместе со строкой профиля, а не с его
  // выключателем: поставивший роль на паузу обязан остаться способным включить
  // её обратно, а дверь к этому — как раз контекст (ТЗ: «роли включаются и
  // выключаются, не затрагивая личный профиль»).
  const [specialistProfile, myCompanies] = await Promise.all([
    prisma.specialistProfile.findUnique({ where: { userId }, select: { id: true } }),
    prisma.companyMember.findMany({
      where: { userId },
      select: { company: { select: { id: true, displayName: true, legalName: true } } },
      orderBy: { createdAt: "asc" },
      take: 4,
    }),
  ]);
  const hasPro = Boolean(specialistProfile);
  const ctx = parseCabinetContext(query.ctx, hasPro);
  const contexts = cabinetContexts(hasPro);
  // Счётчики нужны отбору: плитка клиентских компаний не рисуется, пока их ноль.
  const groups = cabinetGroups(ctx, { isStaff, hasPro, counts: { advisorClients } });

  const counts: Record<CabinetCounter, number> = {
    notifications: feedTotal,
    cases,
    companies,
    coins,
    exchanges,
    messages,
    subscriptions,
    alerts: priceAlerts + geoAlerts,
    receipts,
    proChats,
    orders,
    classes,
    passes,
    courses,
    minis,
    priceRequests,
    productInvites,
    offers,
    referrals,
    support,
    selfEmployedDocs,
    advisorClients,
    certificates,
  };

  // Хаб клиента (слайс IO): около восьми основных плиток, остальное — под раскрытием.
  // У специалиста разделов и так немного, и делить их незачем.
  const split =
    ctx === "client" ? splitClientHub(groups, counts) : { primary: [], rest: groups };
  const { primary, rest } = split;
  const renderTile = (tile: CabinetTileDef) => (
              <CabinetTile
      key={tile.key}
      href={tile.external ? `/${locale}/${tile.path}` : `/${locale}/cabinet/${tile.path}`}
      icon={tile.icon}
      label={t(tile.labelKey)}
      helpHref={`/${locale}/help/${helpKeyForPersonalTile(tile.key)}`}
      helpLabel={`${tHelp("title")} ${t(tile.labelKey)}`}
      value={tile.counter ? counts[tile.counter] : null}
      hint={tile.hintKey ? t(tile.hintKey) : null}
      badge={
        // У ленты знак плитки — сам колокольчик, и значок с вторым
        // колокольчиком читался бы как «🔔 🔔»: тут хватает числа.
        tile.key === "notifications" && feedUnread > 0
          ? String(feedUnread)
          : tile.key === "messages" && unread > 0
          ? `🔔 ${unread}`
          : tile.key === "companies" && companyInvites > 0
            ? `🔔 ${companyInvites}`
            : tile.key === "productInvites" && productInvites > 0
              ? `🔔 ${productInvites}`
              : tile.key === "offers" && offerUnread > 0
                ? `🔔 ${offerUnread}`
                : null
      }
      colorHex={sectionColorHex(colors, cabinetColorKey(tile.key))}
    />
  );
  const renderGroup = ({ group, tiles }: { group: CabinetGroup; tiles: CabinetTileDef[] }) => (
    <section key={group} className="mb-8 last:mb-0">
      {rest.length > 1 || primary.length > 0 ? (
        <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">
          {t(cabinetGroupKey(group))}
        </h2>
      ) : null}
      <div className={TILE_GRID}>{tiles.map(renderTile)}</div>
    </section>
  );

  // Полоса заполненности карточки (слайс IL): шаги считаются по фактам, своей
  // отметки «пройдено» нет — правило то же, что у мастера.
  const [cardPerson, cardInterests, cardPush] = await Promise.all([
    prisma.personProfile.findUnique({
      where: { userId },
      select: { city: true, countryCode: true, visibility: true },
    }),
    prisma.userInterest.count({ where: { userId } }),
    prisma.pushSubscription.count({ where: { userId } }),
  ]);
  const card = cardProgress({
    firstName: user.firstName,
    image: user.image,
    city: cardPerson?.city ?? null,
    countryCode: cardPerson?.countryCode ?? null,
    interests: cardInterests,
    notifyDailyLimit: user.notifyDailyLimit,
    pushSubscriptions: cardPush,
    visibility: cardPerson?.visibility ?? null,
  });

  return (
    <main className={`${ADMIN_COLUMN} py-10 md:py-14`}>
      <CabinetHashRedirect locale={locale} />
      <header className="mb-8">
        <div className="num mb-2 text-[11px] uppercase tracking-[0.3em] text-muted">
          {t("cabinet.kicker")}
        </div>
        <h1 className="mb-4 text-[28px] font-bold tracking-[-0.03em] sm:text-[36px]">
          {t("cabinet.title")}
        </h1>

        {/* Единственное, что стоит в шапке, — «кто я». Всё прочее ушло в плитки. */}
        <div className="rounded-[22px] border border-hairline bg-card p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full border border-hairline bg-card-alt">
              {user.image ? (
                // Снимок бывает и с чужого хоста (Google, GitHub) — обычный <img>.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.image} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-[18px] font-bold text-muted">
                  {(
                    [user.firstName, user.lastName].filter(Boolean).join(" ") ||
                    user.username ||
                    "?"
                  )
                    .trim()[0]
                    ?.toUpperCase()}
                </span>
              )}
            </div>
            {/* Три строки, всегда в одном порядке: имя, `@имя-входа`, почта.
                Прежде имя и ник стояли в одном ряду с переносом — у короткого
                имени ник оказывался сбоку, у длинного уезжал вниз, а аватар,
                выровненный по центру, висел между строками. Просьба владельца
                дословно: «никнейм снизу, в ряд с именем».

                Имя входа и почта — одно длинное слово без пробелов, и на 280 px
                они распирали шапку. `anywhere` уменьшает и минимальную ширину
                блока, чего `break-words` не делает; почту при этом **не режем**
                многоточием: обрезанный адрес бесполезен. */}
            <div className="min-w-0">
              <div className="text-[20px] font-bold leading-tight tracking-[-0.02em] [overflow-wrap:anywhere]">
                {[user.firstName, user.lastName].filter(Boolean).join(" ") || user.username}
              </div>
              <div className="num mt-0.5 text-[13px] text-muted [overflow-wrap:anywhere]">
                @{user.username}
              </div>
              <div className="mt-1 text-[13px] text-muted [overflow-wrap:anywhere]">
                {user.email ? (
                  <>
                    {user.email}
                    {user.emailVerified ? " ✓" : ""}
                  </>
                ) : (
                  t("cabinet.hub.noEmail")
                )}
              </div>
            </div>
          </div>
          {card.next ? (
            <div className="mt-4">
              <div className="text-[13px]">{t("cardWizard.meter.filled", { percent: card.percent })}</div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hairline" aria-hidden>
                <i className="block h-full rounded-full bg-accent" style={{ width: `${card.percent}%` }} />
              </div>
              {/* Действие — кнопкой, а не словом (правило AN): следующий
                  незаполненный шаг, а не список всех. */}
              <Link
                href={`/${locale}/cabinet/welcome?step=${card.next}`}
                className={`${ADMIN_PILL} mt-3 border-accent text-accent`}
              >
                {t(`cardWizard.meter.next.${card.next}`)}
              </Link>
            </div>
          ) : null}
          <Link
            href={`/${locale}/cabinet/profile`}
            className={`${ADMIN_BUTTON_SECONDARY} mt-4 sm:w-fit sm:px-8`}
          >
            {t("cabinet.hub.editProfile")}
          </Link>
        </div>
      </header>

      {/* Полоса контекста (ТЗ универсального профиля): она меняет набор разделов,
          но не учётную запись. Компания контекстом не становится — её кнопка
          ведёт в кабинет предприятия, у которого свои группы с слайса BM. */}
      {contexts.length > 1 || myCompanies.length > 0 ? (
        <nav className={`${ADMIN_TAB_STRIP} -mx-4 mb-7 md:mx-0`}>
          {contexts.map((key) => {
            const look = adminChoiceLook(null, key === ctx);
            return (
              <Link
                key={key}
                href={key === "client" ? `/${locale}/cabinet` : `/${locale}/cabinet?ctx=${key}`}
                className={`${ADMIN_TAB} ${look.className}`}
              >
                {t(cabinetContextKey(key))}
              </Link>
            );
          })}
          {myCompanies.map(({ company }) => {
            const look = adminChoiceLook(null, false);
            return (
              <Link
                key={company.id}
                href={`/${locale}/cabinet/companies/${company.id}`}
                className={`${ADMIN_TAB} ${look.className} max-w-[200px] truncate`}
              >
                {company.displayName || company.legalName}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {primary.length > 0 ? (
        <section className="mb-8">
          <div className={TILE_GRID}>{primary.map(renderTile)}</div>
        </section>
      ) : null}
      {rest.length > 0 ? (
        primary.length > 0 ? (
          <details className="mb-8 group/all">
            <summary className={`${ADMIN_BUTTON_SECONDARY} cursor-pointer list-none`}>
              {t("cabinet.hub.allSections", { count: rest.reduce((n, g) => n + g.tiles.length, 0) })}
            </summary>
            <div className="mt-6">{rest.map(renderGroup)}</div>
          </details>
        ) : (
          rest.map(renderGroup)
        )
      ) : null}
      {/* Установка приложением (слайс GW): компонент сам решает, есть ли что
          предлагать — у установленного и у настольного браузера он пуст. */}
      <InstallApp />
    </main>
  );
}
