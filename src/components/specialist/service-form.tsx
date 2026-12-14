"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { saveSpecialistService, setServiceStatus } from "@/app/actions/specialist-services";
import { SPECIALIST_SKILLS } from "@/lib/specialists/skills";
import { DAY_KEYS, SLOT_KEYS, type Availability } from "@/lib/specialists/availability";
import {
  SERVICE_ABOUT_MAX,
  SERVICE_PRICE_MAX,
  TITLE_MAX,
  type ServiceStatus,
} from "@/lib/specialists/services";
import {
  ADMIN_BUTTON,
  ADMIN_BUTTON_SECONDARY,
  ADMIN_FILTER_GRID,
  ADMIN_FILTER_TILE,
  ADMIN_TOGGLE_OFF,
  ADMIN_TOGGLE_ON,
} from "@/lib/admin-ui";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { ZoneField, type ZoneValue } from "@/components/specialist/zone-field";

export type ServiceFormValues = {
  skill: string;
  title: string;
  about: string;
  priceText: string;
  onsite: boolean;
  atPlace: boolean;
  online: boolean;
  zone: ZoneValue;
  availability: Availability;
  asSelf: boolean;
  companyIds: string[];
};

/**
 * Форма направления услуг (слайс GF).
 *
 * Вид — существующими правилами (плитки `ADMIN_FILTER_TILE`, кнопки 48 px,
 * полотно `CARD_PANEL`): просьба владельца 3 декабря — «плиточки, отцентрованно,
 * единый дизайн», и своих правил вида слайс не заводит.
 *
 * Публикация стоит отдельной кнопкой и сперва сохраняет: иначе человек
 * опубликовал бы вчерашние данные (приём включения профиля в DB).
 */
export function ServiceForm({
  locale,
  id,
  status,
  initial,
  companies,
}: {
  locale: string;
  /** `null` — новое направление: действие создаст строку и вернёт её номер. */
  id: string | null;
  status: ServiceStatus;
  initial: ServiceFormValues;
  /** Предприятия с двумя согласиями DD: больше выбирать не из чего. */
  companies: { id: string; name: string }[];
}) {
  const t = useTranslations("cabinetSpecialist");
  const ts = useTranslations("specialist");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [v, setV] = useState<ServiceFormValues>(initial);
  /**
   * Номер строки живёт состоянием, а не только свойством: новое направление
   * получает его в ответе действия, и второе нажатие обязано править ту же
   * строку, а не заводить вторую.
   */
  const [rowId, setRowId] = useState<string | null>(id);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function patch(p: Partial<ServiceFormValues>) {
    setV((prev) => ({ ...prev, ...p }));
    setErr(null);
    setSaved(false);
  }

  function toggleSlot(day: (typeof DAY_KEYS)[number], index: number) {
    const row = [...v.availability[day]] as [boolean, boolean, boolean];
    row[index] = !row[index];
    patch({ availability: { ...v.availability, [day]: row } });
  }

  function payload() {
    return {
      id: rowId ?? undefined,
      skill: v.skill,
      title: v.title,
      about: v.about,
      priceText: v.priceText,
      onsite: v.onsite,
      atPlace: v.atPlace,
      online: v.online,
      zoneLat: v.zone.zoneLat,
      zoneLon: v.zone.zoneLon,
      zoneLabel: v.zone.zoneLabel,
      radiusKm: v.zone.radiusKm,
      availability: v.availability,
      asSelf: v.asSelf,
      companyIds: v.companyIds,
    };
  }

  function save(thenPublish: boolean) {
    start(async () => {
      const res = await saveSpecialistService(payload());
      if (!res.ok) {
        setErr(t(`err.${res.reason}`));
        return;
      }
      /**
       * Адрес новой строки ставим **без перехода**: `router.replace` размонтирует
       * страницу, и отказ публикации («поставьте метку на карту») исчезал бы с
       * экрана в ту же секунду — черновик сохранён, а человек не знает, почему
       * он не опубликован (дефект того же класса, что погасшая кнопка в BG).
       * Поймано живым прогоном.
       */
      if (!rowId) {
        setRowId(res.id);
        window.history.replaceState(null, "", `/${locale}/cabinet/specialist/services/${res.id}`);
      }
      if (thenPublish) {
        const pub = await setServiceStatus(res.id, "ACTIVE");
        if (!pub.ok) {
          setErr(t(`err.${pub.reason}`));
          setSaved(true);
          return;
        }
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {/* 1. Профессия — плитками: чипы по 11 px пальцем не берутся (правило AN). */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("service.skillHeading")}</div>
        <p className="mb-3 text-[12.5px] text-muted">{t("service.skillHint")}</p>
        <div className={ADMIN_FILTER_GRID}>
          {SPECIALIST_SKILLS.map((key) => {
            const active = v.skill === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => patch({ skill: key })}
                className={`${ADMIN_FILTER_TILE} items-center text-center ${
                  active
                    ? "border-accent bg-accent/10 text-foreground shadow-[0_0_0_1px_var(--color-accent)]"
                    : "border-hairline text-muted hover:border-accent/60 hover:text-foreground"
                }`}
              >
                <span className="text-[13px] font-semibold leading-tight">{ts(`skill.${key}`)}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Слова: заголовок, рассказ, цена строкой. */}
      <section className={`${CARD_PANEL} space-y-3`}>
        <div className={CARD_HEADING}>{t("service.aboutHeading")}</div>
        <label className="block">
          <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
            {t("service.title")}
          </span>
          <input
            value={v.title}
            maxLength={TITLE_MAX}
            onChange={(e) => patch({ title: e.target.value })}
            placeholder={t("service.titlePlaceholder")}
            className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
            {t("service.about")}
          </span>
          <textarea
            value={v.about}
            maxLength={SERVICE_ABOUT_MAX}
            rows={5}
            onChange={(e) => patch({ about: e.target.value })}
            placeholder={t("service.aboutPlaceholder")}
            className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
            {t("service.price")}
          </span>
          <input
            value={v.priceText}
            maxLength={SERVICE_PRICE_MAX}
            onChange={(e) => patch({ priceText: e.target.value })}
            placeholder={t("service.pricePlaceholder")}
            className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
          />
        </label>
        <p className="text-[12px] text-muted">{t("service.priceHint")}</p>
      </section>

      {/* 3. Формат: хотя бы один — иначе непонятно, как заказ исполняется. */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("service.formatHeading")}</div>
        <div className="grid gap-2 sm:grid-cols-3">
          {(
            [
              ["onsite", v.onsite],
              ["atPlace", v.atPlace],
              ["online", v.online],
            ] as const
          ).map(([key, active]) => (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => patch({ [key]: !active } as Partial<ServiceFormValues>)}
              className={active ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
            >
              {ts(`format.${key}`)}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-muted">{t("service.formatHint")}</p>
      </section>

      {/* 4. Зона — только там, где есть место: онлайн её не спрашивает вовсе. */}
      {(v.onsite || v.atPlace) && (
        <section className={CARD_PANEL}>
          <div className={CARD_HEADING}>{t("zone.heading")}</div>
          <ZoneField value={v.zone} onChange={(p) => patch({ zone: { ...v.zone, ...p } })} />
        </section>
      )}

      {/* 5. График этого направления. Пояс — у профиля: он один на человека. */}
      <section className={`${CARD_PANEL} space-y-3`}>
        <div className={CARD_HEADING}>{t("hours.heading")}</div>
        <div className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))] gap-1.5">
          <span />
          {SLOT_KEYS.map((slot) => (
            <span key={slot} className="pb-1 text-center text-[11px] uppercase tracking-wider text-muted">
              {ts(`slot.${slot}`)}
            </span>
          ))}
          {DAY_KEYS.map((day) => (
            <div key={day} className="contents">
              <span className="flex min-h-11 items-center pe-1 text-[12px] font-semibold text-muted-strong">
                {ts(`dayShort.${day}`)}
              </span>
              {SLOT_KEYS.map((slot, i) => {
                const active = v.availability[day][i];
                return (
                  <button
                    key={slot}
                    type="button"
                    aria-pressed={active}
                    aria-label={`${ts(`dayShort.${day}`)} ${ts(`slot.${slot}`)}`}
                    onClick={() => toggleSlot(day, i)}
                    className={`min-h-11 rounded-[12px] border text-[12px] font-semibold transition-colors ${
                      active
                        ? "border-accent bg-accent/15 text-foreground"
                        : "border-hairline bg-bg-tint text-muted"
                    }`}
                  >
                    {active ? t("hours.on") : "—"}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <p className="text-[12px] text-muted">{t("service.hoursHint")}</p>
      </section>

      {/* 6. От чьего имени (ТЗ § «От чьего имени я работаю»). Предприятия — только
          те, что сами включили «может принимать заказы от имени компании» (DD). */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("service.actingHeading")}</div>
        <div className="grid gap-2">
          <button
            type="button"
            aria-pressed={v.asSelf}
            onClick={() => patch({ asSelf: !v.asSelf })}
            className={v.asSelf ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
          >
            {ts("service.asSelf")}
          </button>
          {companies.map((c) => {
            const active = v.companyIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  patch({
                    companyIds: active
                      ? v.companyIds.filter((x) => x !== c.id)
                      : [...v.companyIds, c.id],
                  })
                }
                className={active ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
              >
                {ts("service.asCompany", { company: c.name })}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[12px] text-muted">
          {companies.length === 0 ? t("service.actingNoCompanies") : t("service.actingHint")}
        </p>
      </section>

      {err && (
        <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
          {err}
        </p>
      )}
      {/* «Сохранено» рядом с отказом публикации — не противоречие, а два разных
          факта: черновик записан, в карусель он не ушёл и сказано почему. */}
      {saved && <p className="text-center text-[13px] font-semibold text-up">{t("service.savedDraft")}</p>}

      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={pending} onClick={() => save(false)} className={ADMIN_BUTTON_SECONDARY}>
          {t("service.save")}
        </button>
        {status === "ACTIVE" ? (
          <p className="flex min-h-12 items-center justify-center text-center text-[12.5px] text-muted">
            {t("service.alreadyPublished")}
          </p>
        ) : (
          <button type="button" disabled={pending} onClick={() => save(true)} className={ADMIN_BUTTON}>
            {t("service.saveAndPublish")}
          </button>
        )}
      </div>
    </div>
  );
}
