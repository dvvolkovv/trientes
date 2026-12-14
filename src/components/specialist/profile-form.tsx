"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { saveSpecialistProfile, setSpecialistEnabled } from "@/app/actions/specialist";
import { ABOUT_MAX, HEADLINE_MAX } from "@/lib/specialists/profile";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { CardIcon } from "@/components/company-card/icons";

/**
 * Профиль специалиста в кабинете (слайс DB, перестроен в GF).
 *
 * Здесь остался **человек**: выключатель профиля, слова о себе и часовой пояс.
 * Профессия, цена, зона, график и «свободен сейчас» переехали в направление
 * (`ServiceForm`) — так в ТЗ дословно, и спрашивать их дважды значило бы завести
 * второго автора одного факта (правило BI).
 *
 * Весь вид — уже существующими правилами: кнопки 48 px, полотно и заголовок
 * раздела из `company-card-ui`; своих правил вида слайс не заводит.
 */
export type ProfileFormValues = {
  headline: string;
  about: string;
  timezone: string;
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

  function save() {
    start(async () => {
      const res = await saveSpecialistProfile(v);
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
      const saveRes = await saveSpecialistProfile(v);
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

  return (
    <div className="space-y-4">
      {/* 1. Сам выключатель профиля — первым: он отвечает на вопрос «я на карте
          или нет», и он старше статуса любого направления. */}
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
          <Link href={`/${locale}/pro/${username}`} className={`${CARD_ACTION} mt-2`}>
            <CardIcon name="user" />
            {t("switch.preview")}
          </Link>
        )}
      </section>

      {/* 2. Слова о себе — общие, а не о работе: о работе говорит направление. */}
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
      </section>

      {/* 3. Пояс: без него «свободен сейчас» не считается ни у одного направления
          (правило BN), поэтому включение профиля требует именно его. */}
      <section className={`${CARD_PANEL} space-y-3`}>
        <div className={CARD_HEADING}>{t("timezone.heading")}</div>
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
        <p className="text-[12px] text-muted">{t("timezone.hint")}</p>
      </section>

      {err && (
        <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
          {err}
        </p>
      )}
      {saved && !err && <p className="text-center text-[13px] font-semibold text-up">{t("saved")}</p>}

      <button type="button" disabled={pending} onClick={save} className={ADMIN_BUTTON}>
        {t("save")}
      </button>
    </div>
  );
}
