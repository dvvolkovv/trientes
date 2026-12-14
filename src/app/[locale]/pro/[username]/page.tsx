import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { readSpecialistCard } from "@/lib/specialists/read";
import { readPublicServices } from "@/lib/specialists/service-read";
import { ServiceCardView } from "@/components/specialist/service-card-view";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { CardIcon } from "@/components/company-card/icons";
import { SpecialistWriteButton } from "@/components/specialist/write-button";
import { CallSpecialistButton } from "@/components/orders/call-button";
import { activeOrderIdForPair } from "@/lib/orders/stats";
import { DossierRequestButton, type HiringCompany } from "@/components/specialist/dossier-request-button";
import { readHiringCompanies } from "@/lib/specialists/dossier-read";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; username: string }>;
}): Promise<Metadata> {
  const { locale, username } = await params;
  const t = await getTranslations({ locale, namespace: "specialist" });
  const card = await readSpecialistCard(username);
  if (!card) return { title: t("notFoundTitle"), robots: { index: false, follow: false } };
  return {
    title: t("metaTitle", { name: card.displayName }),
    description: card.headline ?? t("metaDescription", { name: card.displayName }),
    // Поиску страницу пока не отдаём: отзывов и закрытых заказов у карточки ещё
    // нет (они приходят со циклом заказа), а открытая регистрация плюс
    // свободный текст — это приглашение спаму. Находят специалиста навигатором;
    // снять запрет — одна строка в день, когда в карточке появятся работы.
    robots: { index: false, follow: true },
  };
}

/**
 * Публичная карточка специалиста (слайс DB, перестроена в GF) — первая публичная
 * страница живого человека на платформе.
 *
 * С слайса GF «где, когда и почём» живёт в направлениях: у человека их 0…N, у
 * каждого свои цена, формат, зона, график и состояние. Шапка отвечает «кто это»,
 * направления — «что он делает», и карточка направления здесь та же, что в
 * каталоге и в навигаторе (ТЗ: один источник данных).
 *
 * Экранов два, но страница одна: «на карте» — это навигатор, и уводить туда
 * тремя кнопками, как у предприятия (CU), незачем — у специалиста нет ни витрины,
 * ни товаров. Поэтому вместо полосы экранов плитка «Открыть на карте».
 *
 * Весь вид — существующими правилами (`CARD_PANEL`, `CARD_ACTION`, знаки CV):
 * просьба владельца 3 декабря — «плиточки, отцентрованно, единый дизайн», и
 * своих правил вида слайс не заводит.
 */
export default async function SpecialistCardPage({
  params,
}: {
  params: Promise<{ locale: string; username: string }>;
}) {
  const { locale, username } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const card = await readSpecialistCard(username);
  if (!card) notFound();

  const session = await auth();
  const viewerId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const outsider = viewerId !== null && viewerId !== card.userId;
  const [thread, activeOrderId] = await Promise.all([
    outsider
      ? prisma.specialistThread.findUnique({
          where: {
            specialistUserId_customerUserId: { specialistUserId: card.userId, customerUserId: viewerId! },
          },
          select: { id: true },
        })
      : Promise.resolve(null),
    // Живой заказ этой пары: тогда «Вызвать» ведёт в него, а не заводит второй.
    outsider ? activeOrderIdForPair(card.userId, viewerId!) : Promise.resolve(null),
  ]);

  // Досье (слайс DF): кнопку видит **только** носитель права `hiring` в
  // залистованном предприятии. Уровень 1 о досье не говорит ничего — ни числа
  // бумаг, ни их видов, и постороннему тут нет даже намёка.
  const hiring = outsider
    ? await readHiringCompanies(viewerId!, card.userId)
    : { visible: false, blocked: false, companies: [] };
  const services = await readPublicServices(card.userId);
  // Карта открывается, если у человека есть место, с которого он выезжает, —
  // а не только когда он свободен прямо сейчас: ссылку сосед сохраняет, и ночью
  // она не должна исчезать (правило DB «цель отдаётся и занятому»). Ссылки без
  // единого места нет вовсе: она вела бы на пустое поле (правило CD).
  const mapHref = services.some((s) => s.onsite && s.zoneLat !== null && s.status === "ACTIVE")
    ? `/${locale}/crypto-map?pro=${card.username}`
    : null;
  const initials = (card.displayName || card.username).trim().slice(0, 1).toUpperCase();
  const skills = [...new Set(services.map((s) => s.skill))];

  return (
    <main className={`${ADMIN_COLUMN} space-y-4 py-8 md:py-12`}>
      {/* Опознание: кто это, чем занят, свободен ли сейчас. */}
      <section className={CARD_PANEL}>
        <div className="flex items-start gap-3">
          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border border-hairline bg-card-alt">
            {card.avatarUrl ? (
              // Снимок бывает и с чужого хоста (Google, GitHub) — обычный <img>.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={card.avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-[20px] font-bold text-muted">
                {initials}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            {/* Профессии — его направлений, а не отдельного набора: набор был
                вторым автором того же факта и в GF убран. */}
            <div className="num text-[11px] uppercase tracking-[0.18em] text-muted">
              {skills.map((s) => t(`specialist.skill.${s}`)).join(" · ") || t("specialist.noSkills")}
            </div>
            <h1 className="mt-0.5 text-[22px] font-bold tracking-[-0.02em] [overflow-wrap:anywhere] sm:text-[26px]">
              {card.displayName || card.username}
            </h1>
            <div className="num text-[13px] text-muted">@{card.username}</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* Плашки состояния в шапке нет: «свободен» бывает у одного
              направления и не бывает у другого, и одна плашка на всё врала бы
              (правило CV «один факт — одно место»). */}
          <span className="text-[12px] text-muted">
            {t("specialist.since", {
              date: new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric" }).format(card.since),
            })}
          </span>
        </div>
        {card.headline && <p className="mt-3 text-[14px] font-semibold text-foreground">{card.headline}</p>}

        {/* Отметка компании (слайс DD, ТЗ § «уровни доверия», уровень 3). Два
            согласия разом: человек принял приглашение, предприятие включило
            «может принимать заказы от имени компании». Снятое надзором
            предприятие отметки не даёт — правило живёт в выборке карточки. */}
        {card.companies.length > 0 && (
          <div className="mt-3 space-y-2">
            {card.companies.map((c) => (
              <Link
                key={c.id}
                href={`/${locale}/companies/${c.id}`}
                className="flex items-center gap-2 rounded-[14px] border border-hairline bg-card-alt px-3 py-2 transition-colors hover:border-accent/60"
              >
                {c.logoUrl ? (
                  // Логотип предприятия бывает и чужого хоста — обычный <img>.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.logoUrl} alt="" className="h-7 w-7 rounded-[8px] object-cover" />
                ) : null}
                <span className="text-[13px] font-semibold">
                  {t("specialist.worksFor", { company: c.name })}
                </span>
              </Link>
            ))}
          </div>
        )}

        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {/* Своей же карточке «написать» не предлагаем: у владельца под ней
              стоит правка профиля, а кнопка «войдите, чтобы написать» на своей
              странице — обманка (правило BI). */}
          {/* «Вызвать» — главное действие карточки (ТЗ): кнопка заказа стоит
              впереди разговора, потому что за ней и приходят. */}
          {viewerId !== card.userId && (
            <CallSpecialistButton
              locale={locale}
              username={card.username}
              signedIn={Boolean(viewerId)}
              activeOrderId={activeOrderId}
            />
          )}
          {viewerId !== card.userId && (
            <SpecialistWriteButton
              locale={locale}
              username={card.username}
              signedIn={Boolean(viewerId)}
              threadId={thread?.id ?? null}
            />
          )}
          {hiring.visible ? (
            <DossierRequestButton
              locale={locale}
              username={card.username}
              companies={hiring.companies}
              blockedReason={hiring.blocked ? t("dossier.request.err.daily_limit") : null}
            />
          ) : null}
          {mapHref && (
            <Link href={mapHref} className={CARD_ACTION}>
              <CardIcon name="pin" />
              {t("specialist.openMap")}
            </Link>
          )}
        </div>
        {viewerId === card.userId && (
          <Link href={`/${locale}/cabinet/specialist`} className={`${CARD_ACTION} mt-2`}>
            <CardIcon name="user" />
            {t("specialist.editMine")}
          </Link>
        )}
      </section>

      {card.about && (
        <section className={CARD_PANEL}>
          <div className={CARD_HEADING}>{t("specialist.aboutHeading")}</div>
          <p className="whitespace-pre-line text-[14px] leading-relaxed text-muted-strong">{card.about}</p>
        </section>
      )}

      {/* Направления услуг (ТЗ § «Направления»): 0…N карточек, у каждой свои
          цена, формат, зона, график и состояние. Ни одного — говорим это
          словами: пустое место читалось бы как сбой (правило BN). */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("specialist.servicesHeading")}</div>
        <p className="text-[13px] text-muted">
          {services.length === 0 ? t("specialist.servicesEmpty") : t("specialist.servicesNote")}
        </p>
      </section>
      {services.map((s) => (
        <ServiceCardView key={s.id} locale={locale} card={s} />
      ))}

      {/* Оценки за занятия (слайс FJ, решение C1): вторая ось отзыва покупателя.
          Своя секция, а не цифра рядом с рейтингом заказов: там шкала 0…100 по
          подписанному акту, здесь пять звёзд — одно число двух шкал не бывает
          (правило CV «один факт — одно место»). Оценок нет — секции нет вовсе. */}
      {card.classRating && card.classRating.count > 0 && card.classRating.average !== null && (
        <section className={CARD_PANEL}>
          <div className={CARD_HEADING}>{t("specialist.classRatingHeading")}</div>
          <p className="num text-[22px] font-bold">
            {card.classRating.average.toFixed(1)}
            <span className="text-accent"> ★</span>
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {t("specialist.classRatingVotes", { votes: card.classRating.count })}
          </p>
          <p className="mt-2 text-[12px] text-muted">{t("specialist.classRatingNote")}</p>
        </section>
      )}

      {/* Рейтинг (слайс DE): средняя оценка и число выполненных заказов. Оценок
          нет — говорим это словами: «0,0 ★» объявляло бы измерение, которого не
          было (прецедент `levelFor(null)` в BD). */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("specialist.ratingHeading")}</div>
        {card.rating && card.rating.votes > 0 ? (
          <>
            <p className="num text-[22px] font-bold">
              {card.rating.average.toFixed(1)}
              <span className="text-accent"> ★</span>
            </p>
            <p className="mt-1 text-[13px] text-muted">
              {t("specialist.ratingVotes", { votes: card.rating.votes })}
              {/* Ноль выполненных печатаем только когда он не ноль: «Оценок: 1 ·
                  Выполнено заказов: 0» читается как противоречие, хотя это
                  честный спорный заказ (правило BD о числе, которого не было). */}
              {card.rating.done > 0
                ? ` · ${t("specialist.ordersDone", { done: card.rating.done })}`
                : ""}
            </p>
          </>
        ) : (
          <p className="text-[13px] text-muted">
            {card.rating && card.rating.done > 0
              ? t("specialist.ordersDone", { done: card.rating.done })
              : t("specialist.ratingSoon")}
          </p>
        )}
      </section>
    </main>
  );
}
