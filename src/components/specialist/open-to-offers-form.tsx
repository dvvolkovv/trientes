"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { saveOpenToOffers } from "@/app/actions/specialist";
import { ADMIN_BUTTON, ADMIN_TOGGLE_OFF, ADMIN_TOGGLE_ON } from "@/lib/admin-ui";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { CountryPicker } from "@/components/common/country-picker";
import { EMPLOYMENT_KINDS, OFFER_AREAS_MAX, OFFER_CITY_MAX } from "@/lib/specialists/offers";

/**
 * «Открыт для предложений компаний» (слайс GG, ТЗ § «Видимость для компаний»).
 *
 * Выключен по умолчанию: компании видят специалиста, только если он сам это
 * разрешил. Уточнения (тип занятости, направления, страны и города) живут под
 * выключателем и сохраняются тем же нажатием — это одна настройка, а не пять.
 *
 * Пустой список направлений, стран и городов законен и читается как «все»; об
 * этом сказано строкой, а не оставлено на догадку (правило BN).
 */
export function OpenToOffersForm({
  initial,
  services,
}: {
  initial: { openToOffers: boolean; kinds: string[]; serviceIds: string[]; countries: string[]; cities: string[] };
  services: { id: string; title: string }[];
}) {
  const t = useTranslations("companyOffers.open");
  const tErr = useTranslations("companyOffers.err");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [on, setOn] = useState(initial.openToOffers);
  const [kinds, setKinds] = useState<string[]>(initial.kinds);
  const [serviceIds, setServiceIds] = useState<string[]>(initial.serviceIds);
  const [countries, setCountries] = useState<string[]>(initial.countries);
  const [cities, setCities] = useState<string[]>(initial.cities);
  const [city, setCity] = useState("");
  const [err, setErr] = useState<string | null>(null);
  /**
   * Где показать отказ. Кнопок две — переключатель вверху и «Сохранить» внизу, —
   * и одно место на обе означало бы, что нажавший переключатель читает ответ за
   * краем экрана (дословно дефект CL и EI, найденный живым прогоном).
   */
  const [errAt, setErrAt] = useState<"toggle" | "save">("save");
  const [saved, setSaved] = useState(false);

  function toggle(list: string[], value: string, set: (next: string[]) => void) {
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
    setErr(null);
    setSaved(false);
  }

  function save(nextOn: boolean, from: "toggle" | "save" = "save") {
    setErr(null);
    setErrAt(from);
    start(async () => {
      const res = await saveOpenToOffers({
        openToOffers: nextOn,
        kinds,
        serviceIds,
        countries,
        cities,
      });
      if (res.ok) {
        setOn(res.openToOffers);
        setSaved(true);
        router.refresh();
      } else {
        setErr(tErr(res.reason));
      }
    });
  }

  function addCity() {
    const value = city.trim();
    if (!value) return;
    if (cities.some((c) => c.toLowerCase() === value.toLowerCase())) {
      setCity("");
      return;
    }
    setCities([...cities, value].slice(0, OFFER_AREAS_MAX));
    setCity("");
    setSaved(false);
  }

  return (
    <section className={CARD_PANEL}>
      <div className={CARD_HEADING}>{t("heading")}</div>
      <p className="mb-3 text-[13px] text-muted-strong">{on ? t("onText") : t("offText")}</p>
      <button
        type="button"
        disabled={pending}
        aria-pressed={on}
        onClick={() => save(!on, "toggle")}
        className={`${CARD_ACTION} ${on ? "border-accent bg-accent/10" : ""} disabled:opacity-60`}
      >
        {on ? t("turnOff") : t("turnOn")}
      </button>

      {err && errAt === "toggle" && (
        <p className="mt-2 rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
          {err}
        </p>
      )}

      <div className="mt-4 space-y-4">
        <div>
          <div className="text-[13px] font-semibold">{t("kinds")}</div>
          <p className="mt-1 text-[12px] text-muted">{t("kindsHint")}</p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {EMPLOYMENT_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kinds.includes(k)}
                onClick={() => toggle(kinds, k, setKinds)}
                className={kinds.includes(k) ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
              >
                {t(`kind.${k}`)}
              </button>
            ))}
          </div>
        </div>

        {services.length > 0 && (
          <div>
            <div className="text-[13px] font-semibold">{t("services")}</div>
            <p className="mt-1 text-[12px] text-muted">{t("servicesHint")}</p>
            <div className="mt-2 grid grid-cols-1 gap-2">
              {services.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={serviceIds.includes(s.id)}
                  onClick={() => toggle(serviceIds, s.id, setServiceIds)}
                  className={serviceIds.includes(s.id) ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
                >
                  {s.title}
                </button>
              ))}
            </div>
          </div>
        )}

        <CountryPicker
          value={countries}
          onChange={(next) => {
            setCountries(next);
            setSaved(false);
          }}
          label={t("countries")}
          hint={t("countriesHint")}
          searchPlaceholder={t("countrySearch")}
          max={OFFER_AREAS_MAX}
          disabled={pending}
        />

        <div>
          <div className="text-[13px] font-semibold">{t("cities")}</div>
          <p className="mt-1 text-[12px] text-muted">{t("citiesHint")}</p>
          {cities.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {cities.map((c) => (
                <li key={c}>
                  <button
                    type="button"
                    onClick={() => {
                      setCities(cities.filter((x) => x !== c));
                      setSaved(false);
                    }}
                    className={ADMIN_TOGGLE_ON}
                  >
                    {c} ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              value={city}
              maxLength={OFFER_CITY_MAX}
              onChange={(e) => setCity(e.target.value)}
              placeholder={t("cityPlaceholder")}
              className="min-h-12 w-full rounded-[14px] border border-hairline bg-card px-3 text-[16px]"
            />
            <button type="button" onClick={addCity} className={`${ADMIN_TOGGLE_OFF} sm:w-auto sm:px-5`}>
              {t("cityAdd")}
            </button>
          </div>
        </div>

        {err && errAt === "save" && (
          <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
            {err}
          </p>
        )}
        {saved && <p className="text-[12.5px] font-semibold text-up">{t("saved")}</p>}

        <button
          type="button"
          disabled={pending}
          onClick={() => save(on)}
          className={`${ADMIN_BUTTON} disabled:opacity-60`}
        >
          {t("save")}
        </button>
      </div>
    </section>
  );
}
