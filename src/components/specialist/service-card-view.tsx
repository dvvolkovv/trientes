"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { DutyPill } from "@/components/specialist/duty-pill";
import { activeSlots, DAY_KEYS, SLOT_KEYS } from "@/lib/specialists/availability";
import type { ServiceCard } from "@/lib/specialists/service-read";

/**
 * Карточка направления услуг (слайс GF) — один вид на три поверхности: публичная
 * страница человека, каталог `/pro` и список в кабинете.
 *
 * ТЗ требует этого дословно («в навигаторе и в поиске выглядит одинаково (один
 * источник данных)»), а вторая сборка одного и того же в проекте уже
 * расходилась с первой (урок BX). Поэтому компонент один, а чем он отличается
 * на витрине и в каталоге — только строкой хозяина и ссылкой.
 */
export function ServiceCardView({
  locale,
  card,
  withOwner = false,
  children,
}: {
  locale: string;
  card: ServiceCard;
  /** Строка «кто это делает» — нужна каталогу, на своей странице она повтор. */
  withOwner?: boolean;
  /** Действия: их состав знает страница, а не карточка. */
  children?: React.ReactNode;
}) {
  const t = useTranslations("specialist");
  const skillLabel = t(`skill.${card.skill}`);
  const week = activeSlots(card.availability);
  const formats = [
    card.onsite ? t("format.onsite") : null,
    card.atPlace ? t("format.atPlace") : null,
    card.online ? t("format.online") : null,
  ].filter(Boolean) as string[];

  return (
    <section className={CARD_PANEL}>
      {/* Профессия — кикером, заголовок — словами человека. Пусто — заголовком
          становится название профессии: пустая строка на витрине ничего не
          говорит, а выдумывать за него слова нельзя. */}
      <div className="num text-[11px] uppercase tracking-[0.18em] text-muted">{skillLabel}</div>
      <div className={`${CARD_HEADING} mt-0.5 [overflow-wrap:anywhere]`}>{card.title || skillLabel}</div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <DutyPill duty={card.duty} />
        {card.status === "PAUSED" && (
          <span className="rounded-full border border-hairline bg-card-alt px-2.5 py-1 text-[12px] font-semibold text-muted-strong">
            {t("service.paused")}
          </span>
        )}
        {card.status === "HIDDEN" && (
          <span className="rounded-full border border-hairline bg-card-alt px-2.5 py-1 text-[12px] font-semibold text-muted-strong">
            {t("service.hidden")}
          </span>
        )}
      </div>

      {withOwner && card.owner.username ? (
        <Link
          href={`/${locale}/pro/${card.owner.username}`}
          className="mb-2 flex items-center gap-2 rounded-[14px] border border-hairline bg-card-alt px-3 py-2 transition-colors hover:border-accent/60"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-hairline bg-card">
            {card.owner.avatarUrl ? (
              // Снимок бывает и с чужого хоста (Google, GitHub) — обычный <img>.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={card.owner.avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="text-[13px] font-bold text-muted">
                {(card.owner.displayName || card.owner.username).trim().slice(0, 1).toUpperCase()}
              </span>
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-semibold">
              {card.owner.displayName || card.owner.username}
            </span>
            <span className="num block truncate text-[12px] text-muted">@{card.owner.username}</span>
          </span>
        </Link>
      ) : null}

      {card.about && (
        <p className="mb-2 whitespace-pre-line text-[13.5px] leading-relaxed text-muted-strong">{card.about}</p>
      )}

      <dl className="grid max-w-[460px] gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-[auto_1fr]">
        {formats.length > 0 && (
          <>
            <dt className="text-muted">{t("service.format")}</dt>
            <dd className="font-semibold">{formats.join(" · ")}</dd>
          </>
        )}
        {card.priceText && (
          <>
            <dt className="text-muted">{t("service.price")}</dt>
            <dd className="font-semibold [overflow-wrap:anywhere]">{card.priceText}</dd>
          </>
        )}
        {/* Зона — только там, где есть место: у онлайн-направления её нет вовсе,
            и строка «5 км вокруг» читалась бы как выдумка (правило BI). */}
        {(card.onsite || card.atPlace) && card.zoneLat !== null && (
          <>
            <dt className="text-muted">{t("zone")}</dt>
            <dd className="font-semibold [overflow-wrap:anywhere]">
              {card.zoneLabel
                ? t("zoneWithLabel", { km: card.radiusKm, place: card.zoneLabel })
                : t("zoneRadius", { km: card.radiusKm })}
            </dd>
          </>
        )}
        {/* От чьего имени (ТЗ § «От чьего имени я работаю»). Предприятие стоит
            здесь только при двух согласиях DD — правило живёт в выборке. */}
        <dt className="text-muted">{t("service.acting")}</dt>
        <dd className="font-semibold">
          {[
            card.asSelf ? t("service.asSelf") : null,
            ...card.companies.map((c) => t("service.asCompany", { company: c.name })),
          ]
            .filter(Boolean)
            .join(" · ") || t("service.actingUnset")}
        </dd>
      </dl>

      {week.length > 0 ? (
        <div className="mt-3 max-w-[460px] space-y-1">
          {DAY_KEYS.filter((d) => week.some((r) => r.day === d)).map((day) => {
            const row = week.find((r) => r.day === day)!;
            return (
              <div key={day} className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="text-muted">{t(`day.${day}`)}</span>
                <span className="font-semibold">
                  {SLOT_KEYS.filter((s) => row.slots.includes(s))
                    .map((s) => t(`slot.${s}`))
                    .join(" · ")}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-muted">{t("noHours")}</p>
      )}

      {children ? <div className="mt-3 grid gap-2 sm:grid-cols-2">{children}</div> : null}
    </section>
  );
}
