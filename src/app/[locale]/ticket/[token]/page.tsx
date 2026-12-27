import { placeWithRoom } from "@/lib/classes/room";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { sessionWord } from "@/lib/classes/session-words";
import { auth } from "@/auth";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { bringWithOf, readBookingByTicket } from "@/lib/classes/read";
import { cashAcceptAllowed, paymentState, ticketBadge } from "@/lib/classes/payment";
import { AcceptCash } from "@/components/classes/accept-cash";
import { hashTicketToken, ticketUrl } from "@/lib/classes/ticket";
import { canMarkAttendance, formatSlotTime, slotManagedBy } from "@/lib/classes/rules";
import { QrCodeSvg } from "@/components/qr-button";
import { brandQrOf } from "@/lib/brand-qr";
import { MarkAttendance } from "@/components/classes/mark-attendance";

export const dynamic = "force-dynamic";

/**
 * Билет на занятие. Страница-предъявитель: читает тот, у кого ссылка, — как бумажный
 * билет и как копия чека (CK). Поэтому `noindex`.
 *
 * Отметку прихода можно поставить **здесь же**: инструктор наводит камеру на QR с экрана
 * человека, попадает на эту страницу и нажимает одну кнопку. Это не вторая дверь к
 * состоянию — правило одно (`canMarkAttendance` + `slotManagedBy`), и экран с действием
 * читают его вместе.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function TicketPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("classes");
  const booking = await readBookingByTicket(hashTicketToken(token));
  if (!booking) notFound();

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const slot = booking.slot;

  // Вправе ли смотрящий вести этот слот — тогда ему видны кнопки отметки.
  let managed = false;
  if (userId) {
    const { company, permissions } = await getViewerCompanyById(slot.companyId);
    managed =
      Boolean(company) &&
      slotManagedBy(slot, { userId, canEdit: canEditSection(permissions, "classes") });
  }
  const markable = managed && canMarkAttendance(booking, slot, new Date());
  const when = formatSlotTime(slot, locale);
  const holder = booking.user.username ?? booking.user.name ?? "—";

  // Имя предприятия — то же, что в карточке; логотип берём из него же.
  const company = slot.offer.company;
  // Состояние оплаты — одно правило на кабинет, билет и рабочий лист студии.
  const payState = paymentState(booking);
  const cashable = managed
    ? cashAcceptAllowed(booking, { status: slot.status === "SCHEDULED" ? "SCHEDULED" : "CANCELLED" }, {
        // Право `sales` сюда не передаём: страница билета открыта всякому, у кого ссылка,
        // и спрашивать его права незачем — решающей проверкой остаётся само действие.
        canSell: false,
        managesSlot: true,
      }).ok
    : false;
  // Цветной статус (слайс HP): состояние записи и оплата одним утверждением, сумма
  // внутри. Цвет несёт смысл, слова стоят рядом всегда.
  const badge = ticketBadge(booking, { status: slot.status === "SCHEDULED" ? "SCHEDULED" : "CANCELLED" });
  const amountLabel = booking.payAmount === null ? "" : `${Number(booking.payAmount)} ${booking.payCurrency ?? ""}`.trim();
  const badgeClass =
    badge.tone === "ok"
      ? "border-up/50 bg-up/10 text-up"
      : badge.tone === "wait"
        ? "border-accent/50 bg-accent/10 text-accent"
        : "border-hairline bg-card text-muted";

  return (
    <main className="mx-auto w-full max-w-[520px] overflow-x-clip px-4 py-8 md:px-6">
      <header className="mb-4">
        <h1 className="text-[22px] font-bold tracking-[-0.02em]">{t(sessionWord("ticket.title", slot.product.kind))}</h1>
        <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("ticket.bearerHint")}</p>
      </header>

      <section className="rounded-[22px] border border-hairline bg-card p-4">
        <p className="text-[15px] font-semibold">{slot.product.name}</p>
        <p className="num mt-1 text-[15px]">
          {when.day} · {when.time}
        </p>
        <p className="text-[12px] text-muted">{t("inTimezone", { tz: slot.timezone })}</p>
        {/* «Что взять с собой» (слайс FI): билет человек открывает по дороге, и это
            единственное, что ему оттуда нужно помимо времени и места. */}
        {bringWithOf(slot.product) ? (
          <p className="mt-2 text-[13px]">{t("bringWith", { value: bringWithOf(slot.product) as string })}</p>
        ) : null}
        <p className="mt-2 text-sm">
          {slot.online ? t("online") : (placeWithRoom(slot.point?.name, slot.room) ?? "—")}
          {slot.point?.city ? ` · ${slot.point.city}` : ""}
        </p>
        <p className="mt-1 text-[13px] text-muted">
          <Link href={`/${locale}/companies/${company.id}`} className="hover:text-foreground">
            {company.displayName}
          </Link>
        </p>
        {/* Ссылки на трансляцию в билете нет по построению (слайс DZ): билет —
            предъявитель, и ссылка уехала бы вместе со скриншотом. Сказано, где её взять. */}
        {slot.live ? (
          <p className="mt-2 text-[12.5px] leading-snug text-muted">
            {slot.live.platformLabel ? `${slot.live.platformLabel} · ` : ""}
            {slot.live.hasUrl ? t("live.ticketHint", { min: slot.live.opensMin }) : t("live.publicNoLink")}
          </p>
        ) : null}
        <p className="num mt-3 text-[13px]">{t("ticket.holder", { name: holder })}</p>
        {/* Один бейдж вместо двух строк (слайс HP): состояние записи и оплата — одно
            утверждение о билете, и читать о нём дважды человек не должен (правило CV).
            Чека и адресов тут нет — билет предъявитель (правило CK о копии чека). */}
        <p className={`mt-2 inline-block rounded-full border px-3 py-1 text-[13px] font-semibold ${badgeClass}`}>
          {t(sessionWord(`ticket.badge.${badge.key}`, slot.product.kind), { amount: amountLabel })}
        </p>
        {slot.cancelReason ? (
          <p className="mt-1 text-[13px] text-muted">{t("ticket.reason", { reason: slot.cancelReason })}</p>
        ) : null}
      </section>

      {booking.status === "BOOKED" && slot.status === "SCHEDULED" ? (
        <section className="mt-4 flex flex-col items-center rounded-[22px] border border-hairline bg-card p-4">
          <QrCodeSvg text={ticketUrl(locale, token)} label={t("ticket.qrLabel")} size={200} brand={brandQrOf(company)} />
          <p className="mt-2 text-center text-[12px] text-muted">{t("ticket.qrHint")}</p>
        </section>
      ) : null}

      {/* Наличные принимает тот, кто ведёт занятие (решение 5 спеки FZ): он стоит у
          двери и уже отмечает приход. Две кнопки, а не одна: деньги и приход — разные
          факты. */}
      {cashable ? (
        <section className="mt-4">
          <AcceptCash bookingId={booking.id} amountLabel={amountLabel} />
        </section>
      ) : null}

      {managed ? (
        <section className="mt-4">
          {markable ? (
            <MarkAttendance bookingId={booking.id} current={booking.status} />
          ) : (
            <p className="text-[12.5px] text-muted">{t(sessionWord("mark.tooEarly", slot.product.kind))}</p>
          )}
        </section>
      ) : null}

      {/* Строка «платите у продавца» стоит, только пока способ не назван: у оплаченной
          онлайн записи она была бы неправдой (правило AI о подписи-лжи). */}
      {payState === "none" ? <p className="mt-4 text-[12px] text-muted">{t("payNote")}</p> : null}
    </main>
  );
}
