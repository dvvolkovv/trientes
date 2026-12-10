"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  saveSpecialistProfile,
  setSpecialistAvailableNow,
  setSpecialistEnabled,
} from "@/app/actions/specialist";
import { SPECIALIST_SKILLS, MAX_SKILLS } from "@/lib/specialists/skills";
import { DAY_KEYS, SLOT_KEYS, type Availability } from "@/lib/specialists/availability";
import { ABOUT_MAX, HEADLINE_MAX, PRICE_MAX } from "@/lib/specialists/profile";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_FILTER_GRID, ADMIN_FILTER_TILE } from "@/lib/admin-ui";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { CardIcon } from "@/components/company-card/icons";
import { ZoneField, type ZoneValue } from "@/components/specialist/zone-field";

/**
 * Профиль специалиста в кабинете (слайс DB).
 *
 * Весь вид — уже существующими правилами: плитки `ADMIN_FILTER_TILE`, кнопки
 * высотой 48 px, полотно и заголовок раздела из `company-card-ui`. Просьба
 * владельца 3 декабря дословно: «нельзя ссылок в виде кнопок — плиточки, на всех
 * уровнях, отцентрованно, единый дизайн», поэтому ни одного подчёркнутого
 * слова-действия тут нет, а своих правил вида слайс не заводит.
 */
export type ProfileFormValues = {
  skills: string[];
  headline: string;
  about: string;
  priceText: string;
  zone: ZoneValue;
  timezone: string;
  availability: Availability;
  availableNow: boolean;
};

export function SpecialistProfileForm({
  locale,
  username,
  enabled,
  initial,
  timezones,
}: {
  locale: string;
  username: string;
  enabled: boolean;
  initial: ProfileFormValues;
  /** Список поясов берётся у платформы (как в форме точки, решение BN). */
  timezones: string[];
}) {
  const t = useTranslations("cabinetSpecialist");
  const ts = useTranslations("specialist");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [v, setV] = useState<ProfileFormValues>(initial);
  const [on, setOn] = useState(enabled);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function patch(p: Partial<ProfileFormValues>) {
    setV((prev) => ({ ...prev, ...p }));
    setErr(null);
    setSaved(false);
  }

  function toggleSkill(key: string) {
    const has = v.skills.includes(key);
    if (!has && v.skills.length >= MAX_SKILLS) {
      setErr(t("err.too_many_skills"));
      return;
    }
    patch({ skills: has ? v.skills.filter((s) => s !== key) : [...v.skills, key] });
  }

  function toggleSlot(day: (typeof DAY_KEYS)[number], index: number) {
    const row = [...v.availability[day]] as [boolean, boolean, boolean];
    row[index] = !row[index];
    patch({ availability: { ...v.availability, [day]: row } });
  }

  function payload() {
    return {
      skills: v.skills,
      headline: v.headline,
      about: v.about,
      priceText: v.priceText,
      zoneLat: v.zone.zoneLat,
      zoneLon: v.zone.zoneLon,
      zoneLabel: v.zone.zoneLabel,
      radiusKm: v.zone.radiusKm,
      timezone: v.timezone,
      availability: v.availability,
      availableNow: v.availableNow,
    };
  }

  function save() {
    start(async () => {
      const res = await saveSpecialistProfile(payload());
      if (res.ok) {
        setSaved(true);
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  /** Включение сперва сохраняет форму: иначе человек включает вчерашние данные. */
  function flip(next: boolean) {
    start(async () => {
      const saveRes = await saveSpecialistProfile(payload());
      if (!saveRes.ok) {
        setErr(t(`err.${saveRes.reason}`));
        return;
      }
      const res = await setSpecialistEnabled(next);
      if (res.ok) {
        setOn(res.enabled);
        setSaved(true);
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  function flipFree(next: boolean) {
    patch({ availableNow: next });
    start(async () => {
      const res = await setSpecialistAvailableNow(next);
      if (!res.ok) setErr(t(`err.${res.reason}`));
      else router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {/* 1. Сам выключатель профиля — первым: он отвечает на вопрос «я на карте или нет». */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("switch.heading")}</div>
        <p className="mb-3 text-[13px] text-muted-strong">{on ? t("switch.onText") : t("switch.offText")}</p>
        <button
          type="button"
          disabled={pending}
          aria-pressed={on}
          onClick={() => flip(!on)}
          className={on ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}
        >
          {on ? t("switch.turnOff") : t("switch.turnOn")}
        </button>
        {on && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              aria-pressed={v.availableNow}
              onClick={() => flipFree(true)}
              className={
                v.availableNow
                  ? "flex min-h-12 items-center justify-center rounded-[14px] border border-up bg-up/10 px-3 text-[13px] font-semibold"
                  : CARD_ACTION
              }
            >
              {t("switch.free")}
            </button>
            <button
              type="button"
              disabled={pending}
              aria-pressed={!v.availableNow}
              onClick={() => flipFree(false)}
              className={
                !v.availableNow
                  ? "flex min-h-12 items-center justify-center rounded-[14px] border border-down bg-down/10 px-3 text-[13px] font-semibold"
                  : CARD_ACTION
              }
            >
              {t("switch.busy")}
            </button>
          </div>
        )}
        {on && (
          <Link href={`/${locale}/pro/${username}`} className={`${CARD_ACTION} mt-2`}>
            <CardIcon name="user" />
            {t("switch.preview")}
          </Link>
        )}
      </section>

      {/* 2. Профессии — плитками: чипы по 11 px пальцем не берутся (правило AN). */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("skills.heading")}</div>
        <p className="mb-3 text-[12.5px] text-muted">{t("skills.hint", { max: MAX_SKILLS })}</p>
        <div className={ADMIN_FILTER_GRID}>
          {SPECIALIST_SKILLS.map((key) => {
            const active = v.skills.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleSkill(key)}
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

      {/* 3. Слова о себе. */}
      <section className={`${CARD_PANEL} space-y-3`}>
        <div className={CARD_HEADING}>{t("about.heading")}</div>
        <label className="block">
          <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
            {t("about.headline")}
          </span>
          <input
            value={v.headline}
            maxLength={HEADLINE_MAX}
            onChange={(e) => patch({ headline: e.target.value })}
            placeholder={t("about.headlinePlaceholder")}
            className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">{t("about.text")}</span>
          <textarea
            value={v.about}
            maxLength={ABOUT_MAX}
            rows={5}
            onChange={(e) => patch({ about: e.target.value })}
            placeholder={t("about.textPlaceholder")}
            className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">{t("about.price")}</span>
          <input
            value={v.priceText}
            maxLength={PRICE_MAX}
            onChange={(e) => patch({ priceText: e.target.value })}
            placeholder={t("about.pricePlaceholder")}
            className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
          />
        </label>
        <p className="text-[12px] text-muted">{t("about.priceHint")}</p>
      </section>

      {/* 4. Зона выезда. */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("zone.heading")}</div>
        <ZoneField value={v.zone} onChange={(p) => patch({ zone: { ...v.zone, ...p } })} />
      </section>

      {/* 5. График и пояс: без пояса «свободен сейчас» не считается (правило BN). */}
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
        <label className="block">
          <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">{t("hours.timezone")}</span>
          <select
            value={v.timezone}
            onChange={(e) => patch({ timezone: e.target.value })}
            className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
          >
            <option value="">{t("hours.timezoneEmpty")}</option>
            {timezones.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[12px] text-muted">{t("hours.hint")}</p>
      </section>

      {err && (
        <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
          {err}
        </p>
      )}
      {saved && !err && (
        <p className="text-center text-[13px] font-semibold text-up">{t("saved")}</p>
      )}

      <button type="button" disabled={pending} onClick={save} className={ADMIN_BUTTON}>
        {t("save")}
      </button>
    </div>
  );
}
