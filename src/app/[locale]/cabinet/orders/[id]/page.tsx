import { notFound } from "next/navigation";
import Link from "next/link";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { readOrder, type OrderQuoteView } from "@/lib/orders/read";
import { readOrderDocs } from "@/lib/self-employed/read";
import { intlLocale } from "@/lib/locales";
import { isImageMedia, orderMediaUrl, type OrderMedia } from "@/lib/orders/media";
import { ORDER_PASS_SCORE } from "@/lib/orders/rules";
import {
  OrderActSign,
  OrderCancel,
  OrderDecision,
  OrderDocForm,
  OrderQuoteEditor,
  OrderQuoteSign,
  OrderRateForm,
} from "@/components/orders/order-steps";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { LineIcon } from "@/components/icons/line-icon";

export const dynamic = "force-dynamic";

/**
 * Заказ услуги (слайс DE, ТЗ § «Цикл заказа»): один экран на обе стороны.
 *
 * Какие действия показывать, решает сервер тем же правилом, которым их пускает
 * (`can` в `readOrder`): вторая копия правила в браузере разошлась бы с первой
 * (решение BF). Денег в слайсе нет, и каждое место, где по ТЗ стоят деньги,
 * говорит это словами.
 */
function MediaStrip({ media, orderId }: { media: OrderMedia[]; orderId: string }) {
  if (media.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {media.map((m) => {
        const href = orderMediaUrl(orderId, m.name);
        return isImageMedia(m) ? (
          <a key={m.name} href={href} target="_blank" rel="noreferrer" className="block">
            {/* Приватная отдача своим маршрутом: оптимизатор картинок её не
                трогает, иначе снимок осел бы в общем кэше. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={href}
              alt={m.filename}
              className="h-20 w-20 rounded-[12px] border border-hairline object-cover"
            />
          </a>
        ) : (
          <a key={m.name} href={href} target="_blank" rel="noreferrer" className={CARD_ACTION}>
            <LineIcon name="doc" />
            {m.filename}
          </a>
        );
      })}
    </div>
  );
}

export default async function OrderPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, `/cabinet/orders/${id}`);
  const t = await getTranslations();
  const format = await getFormatter();
  const order = await readOrder(id, user.id);
  // Третьей стороны у заказа нет: незваный получает 404, а не пустой экран.
  if (!order) notFound();

  // Бумаги личной бухгалтерии мастера по этому заказу (слайс HM) — читаются после
  // проверки стороны: сторона у заказа ровно одна из двух, и третий сюда не доходит.
  const docs = await readOrderDocs(order.id);

  // От чьего имени человек вправе взять заказ — его отметки предприятий (DD).
  const marks =
    order.side === "SPECIALIST" && order.can.accept
      ? await prisma.companyMember.findMany({
          where: { userId: user.id, canActForCompany: true, company: PUBLIC_COMPANY },
          select: { companyId: true, company: { select: { displayName: true, legalName: true } } },
        })
      : [];

  const signedQuotes = order.quotes.filter((q) => q.signedAt !== null);
  const quoteLine = (q: OrderQuoteView) => (
    <div key={q.id} className="mt-2 rounded-[14px] border border-hairline bg-card-alt p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="num text-[12px] text-muted">{t("serviceOrder.quote.version", { n: q.version })}</span>
        <span className="num text-[15px] font-bold">
          {q.total.toFixed(2)} {q.currency}
        </span>
      </div>
      <div className="mt-2 space-y-1">
        {q.lines.map((l, i) => (
          <div key={i} className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {l.name}
              {/* Единица через дробь: «2 услуга × 7.50» не согласуется в числе ни
                  в одном языке, а ICU-множественное прогон переводов не осиливает
                  (та же развилка, что «В продаже: 1» в BD). */}
              <span className="num text-muted">
                {" · "}
                {t("serviceOrder.quote.lineFormat", {
                  qty: l.qty,
                  price: l.price.toFixed(2),
                  unit: t(`offers.units.${l.unit}`),
                })}
              </span>
            </span>
            <span className="num shrink-0 font-semibold">{l.sum.toFixed(2)}</span>
          </div>
        ))}
      </div>
      {q.note && <p className="mt-2 whitespace-pre-line text-[13px] text-muted-strong">{q.note}</p>}
      <div className="num mt-2 text-[11px] text-muted">
        {q.signedAt
          ? t("serviceOrder.quote.signedAt", {
              at: format.dateTime(q.signedAt, { dateStyle: "medium", timeStyle: "short" }),
            })
          : q.declinedAt
            ? t("serviceOrder.quote.declinedAt", { reason: q.declineReason ?? "" })
            : t("serviceOrder.quote.pending")}
      </div>
    </div>
  );

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("serviceOrder.listTitle")}
      title={`#${order.number} · ${order.title}`}
      backLabel={t("serviceOrder.back")}
      backHref={`/${locale}/cabinet/orders`}
    >
      {/* Опознание: где заказ стоит и что делать дальше — своей стороной. */}
      <section className={CARD_PANEL}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-hairline bg-card-alt px-3 py-1 text-[12px] font-semibold">
            {t(`serviceOrder.status.${order.status}`)}
          </span>
          <span className="text-[12.5px] text-muted">
            {t(`serviceOrder.sideOther.${order.side}`, { who: order.otherName || order.otherUsername })}
          </span>
        </div>
        <p className="mt-2 text-[13.5px] font-semibold">
          {t(`serviceOrder.next.${order.side}.${order.status}`)}
        </p>
        {order.companyName && (
          <p className="mt-2 text-[12.5px] text-muted">
            {order.companyId
              ? t("serviceOrder.onBehalf", { company: order.companyName })
              : order.companyName}
          </p>
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Link href={`/${locale}/cabinet/pro-chats/${order.threadId}`} className={CARD_ACTION}>
            <LineIcon name="mail" />
            {t("serviceOrder.openChat")}
          </Link>
          {order.otherUsername && order.side === "CUSTOMER" && (
            <Link href={`/${locale}/pro/${order.otherUsername}`} className={CARD_ACTION}>
              <LineIcon name="user" />
              {t("serviceOrder.openCard")}
            </Link>
          )}
        </div>
        {order.can.accept && (
          <div className="mt-3">
            <OrderDecision
              orderId={order.id}
              companies={marks.map((m) => ({
                id: m.companyId,
                name: m.company.displayName || m.company.legalName,
              }))}
            />
          </div>
        )}
        {order.declineReason && (
          <p className="mt-3 text-[13px] text-muted-strong">
            {t("serviceOrder.declinedWith", { reason: order.declineReason })}
          </p>
        )}
        {order.cancelledAt && (
          <p className="mt-3 text-[13px] text-muted-strong">
            {t(`serviceOrder.cancelledBy.${order.cancelledBy ?? "CUSTOMER"}`)}
            {order.cancelReason ? ` · ${order.cancelReason}` : ""}
          </p>
        )}
      </section>

      {/* Что нужно (ТЗ шаг 1). Адрес виден только двум сторонам заказа. */}
      <section className={`${CARD_PANEL} mt-4`}>
        <div className={CARD_HEADING}>{t("serviceOrder.request.heading")}</div>
        {order.details && (
          <p className="whitespace-pre-line text-[14px] leading-relaxed text-muted-strong">{order.details}</p>
        )}
        <dl className="mt-3 grid max-w-[460px] gap-x-4 gap-y-2 text-[13.5px] sm:grid-cols-[auto_1fr]">
          {order.address && (
            <>
              <dt className="text-muted">{t("serviceOrder.request.address")}</dt>
              <dd className="font-semibold [overflow-wrap:anywhere]">{order.address}</dd>
            </>
          )}
          {order.preferredAt && (
            <>
              <dt className="text-muted">{t("serviceOrder.request.when")}</dt>
              <dd className="font-semibold">
                {format.dateTime(order.preferredAt, { dateStyle: "medium" })}
              </dd>
            </>
          )}
          <dt className="text-muted">{t("serviceOrder.request.created")}</dt>
          <dd className="num font-semibold">
            {format.dateTime(order.createdAt, { dateStyle: "medium", timeStyle: "short" })}
          </dd>
        </dl>
      </section>

      {/* Дефектовка (ТЗ шаг 2). */}
      {(order.surveyAt || order.can.survey) && (
        <section className={`${CARD_PANEL} mt-4`}>
          <div className={CARD_HEADING}>{t("serviceOrder.survey.heading")}</div>
          {order.surveyNotes ? (
            <p className="whitespace-pre-line text-[14px] leading-relaxed text-muted-strong">
              {order.surveyNotes}
            </p>
          ) : (
            <p className="text-[13px] text-muted">{t("serviceOrder.survey.none")}</p>
          )}
          <MediaStrip media={order.surveyMedia} orderId={order.id} />
          {order.can.survey && (
            <div className="mt-3">
              <OrderDocForm
                orderId={order.id}
                kind="survey"
                initialNotes={order.surveyNotes ?? ""}
                mediaCount={order.surveyMedia.length}
              />
            </div>
          )}
          {!order.can.survey && order.surveyAt && (
            <p className="mt-2 text-[12px] text-muted">{t("serviceOrder.survey.locked")}</p>
          )}
        </section>
      )}

      {/* Смета (ТЗ шаг 3). Итог работы — сумма подписанных смет. */}
      {(order.quotes.length > 0 || order.can.quote) && (
        <section className={`${CARD_PANEL} mt-4`}>
          <div className={CARD_HEADING}>{t("serviceOrder.quote.heading")}</div>
          {order.quotes.length === 0 && <p className="text-[13px] text-muted">{t("serviceOrder.quote.none")}</p>}
          {order.quotes.map(quoteLine)}
          {signedQuotes.length > 0 && order.agreedTotal !== null && (
            <p className="num mt-3 text-[14px] font-bold">
              {t("serviceOrder.quote.agreed", {
                sum: `${order.agreedTotal.toFixed(2)} ${order.agreedCurrency ?? ""}`,
              })}
            </p>
          )}
          {order.can.sign_quote && <OrderQuoteSign orderId={order.id} />}
          {order.can.quote && (
            <div className="mt-3">
              <OrderQuoteEditor
                orderId={order.id}
                currency={order.agreedCurrency ?? "EUR"}
                mode={
                  order.pendingQuote
                    ? "replace"
                    : signedQuotes.length > 0
                      ? "extra"
                      : "first"
                }
              />
            </div>
          )}
        </section>
      )}

      {/* Акт (ТЗ шаг 5). */}
      {(order.actIssuedAt || order.can.act) && (
        <section className={`${CARD_PANEL} mt-4`}>
          <div className={CARD_HEADING}>{t("serviceOrder.act.heading")}</div>
          {order.actNotes && (
            <p className="whitespace-pre-line text-[14px] leading-relaxed text-muted-strong">
              {order.actNotes}
            </p>
          )}
          <MediaStrip media={order.actMedia} orderId={order.id} />
          {order.actSignedAt && (
            <p className="num mt-2 text-[12px] text-muted">
              {t("serviceOrder.act.signedAt", {
                at: format.dateTime(order.actSignedAt, { dateStyle: "medium", timeStyle: "short" }),
              })}
            </p>
          )}
          {order.can.act && (
            <div className="mt-3">
              <OrderDocForm
                orderId={order.id}
                kind="act"
                initialNotes={order.actNotes ?? ""}
                mediaCount={order.actMedia.length}
              />
            </div>
          )}
          {order.can.sign_act && <OrderActSign orderId={order.id} />}
        </section>
      )}

      {/* Оценка (ТЗ шаг 6) и отметка спора. */}
      {(order.ratedAt || order.can.rate) && (
        <section className={`${CARD_PANEL} mt-4`}>
          <div className={CARD_HEADING}>{t("serviceOrder.rate.heading")}</div>
          {order.score !== null ? (
            <>
              <p className="num text-[20px] font-bold">{order.score}%</p>
              {order.reviewText && (
                <p className="mt-2 whitespace-pre-line text-[14px] text-muted-strong">{order.reviewText}</p>
              )}
              <MediaStrip media={order.reviewMedia} orderId={order.id} />
              {order.score < ORDER_PASS_SCORE && (
                <p className="mt-3 text-[13px] font-semibold text-down">{t("serviceOrder.dispute.mark")}</p>
              )}
              {order.score < ORDER_PASS_SCORE && (
                <p className="mt-1 text-[12px] text-muted">{t("serviceOrder.dispute.note")}</p>
              )}
            </>
          ) : (
            <OrderRateForm orderId={order.id} mediaCount={order.reviewMedia.length} />
          )}
        </section>
      )}

      {/* Счёт и чек личной бухгалтерии мастера (слайс HM): бумаги видят **обе** стороны —
          счёт, который заказчик не видит, счётом не является. Выставляются они не здесь, а
          в разделе «Моя бухгалтерия»: номер сквозной по мастеру, и место ему там, где он
          ведёт учёт (правило BW о двух дверях). */}
      {docs.length > 0 && (
        <section className={`${CARD_PANEL} mt-4`}>
          <div className={CARD_HEADING}>{t("selfEmployed.orderDocs.heading")}</div>
          <div className="space-y-2">
            {docs.map((doc) => (
              <div key={doc.id} className="text-[13px] leading-snug">
                <span className="font-semibold">{t(`selfEmployed.doc.${doc.kind}`)}</span>{" "}
                <span className="num">
                  № {doc.number} · {format.dateTime(doc.issuedAt, { dateStyle: "medium" })} ·{" "}
                  {new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: doc.currency }).format(doc.total)}
                </span>
                {doc.taxTotal !== null && doc.taxPercent !== null ? (
                  <span className="text-muted">
                    {" "}
                    ·{" "}
                    {t("selfEmployed.orderDocs.tax", {
                      percent: doc.taxPercent,
                      // Запись суммы — языком страницы: «20 EUR» рядом с «120,00 €» читается
                      // как два разных числа (класс EQ о локальном разделителе).
                      amount: new Intl.NumberFormat(intlLocale(locale), {
                        style: "currency",
                        currency: doc.currency,
                      }).format(doc.taxTotal),
                    })}
                  </span>
                ) : null}
                {doc.payMethod ? (
                  <span className="text-muted"> · {t(`selfEmployed.payMethod.${doc.payMethod}`)}</span>
                ) : null}
                {doc.cancelledAt ? (
                  <span className="text-down"> · {t("selfEmployed.doc.cancelled", { reason: doc.cancelReason ?? "" })}</span>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Журнал шагов: он же карточки в разговоре — своей таблицы у заказа нет. */}
      {order.timeline.length > 0 && (
        <section className={`${CARD_PANEL} mt-4`}>
          <div className={CARD_HEADING}>{t("serviceOrder.timeline")}</div>
          <div className="space-y-1">
            {order.timeline.map((row) => (
              <div key={row.id} className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="min-w-0">{t(`serviceOrder.event.${row.event}`)}</span>
                <span className="num shrink-0 text-[11px] text-muted">
                  {format.dateTime(row.createdAt, { dateStyle: "short", timeStyle: "short" })}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {order.can.cancel && (
        <section className={`${CARD_PANEL} mt-4`}>
          <OrderCancel orderId={order.id} needReason={order.status !== "REQUESTED"} />
        </section>
      )}

      {/* Денег в слайсе нет — и это стоит под заказом, а не прячется в правилах. */}
      <p className="mt-4 text-[12px] text-muted">{t("serviceOrder.noMoneyFooter")}</p>
    </CabinetSectionShell>
  );
}
