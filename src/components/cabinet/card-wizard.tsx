"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { setUsername, updateProfile, removeAvatar } from "@/app/actions/account";
import { setInterest } from "@/app/actions/interests";
import { savePersonProfilePatch } from "@/app/actions/person-profile";
import { setNotifyDailyLimit } from "@/app/actions/notifications";
import { useWebPush } from "@/components/cabinet/use-web-push";
import { VisibilityPills } from "@/components/cabinet/visibility-pills";
import { PersonAvatar } from "@/components/common/person-avatar";
import { FilePicker } from "@/components/common/file-picker";
import { useCountryName } from "@/components/common/country-names";
import { LineIcon } from "@/components/icons/line-icon";
import type { LineIconName } from "@/lib/ui/line-icons";
import { INTEREST_KEYS, type InterestKey } from "@/lib/interests";
import { COUNTRIES } from "@/lib/countries";
import { DAILY_LIMIT_MAX, DAILY_LIMIT_MIN } from "@/lib/notifications/rules";
import type { VisibilityLevel } from "@/lib/person/profile";
import {
  CARD_GOALS,
  CARD_STEPS,
  REQUIRED_STEPS,
  goalHref,
  type CardGoal,
  type CardStep,
} from "@/lib/person/card-steps";
import {
  ADMIN_BUTTON,
  ADMIN_BUTTON_QUIET,
  ADMIN_BUTTON_SECONDARY,
  ADMIN_PILL,
  adminChoiceLook,
} from "@/lib/admin-ui";

type Initial = {
  username: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  image: string | null;
  city: string;
  countryCode: string;
  interests: Record<string, string>;
  dailyLimit: number | null;
  visName: VisibilityLevel;
  visCity: VisibilityLevel;
};

const fieldCls =
  "w-full rounded-[12px] border border-hairline bg-card-alt px-3 py-3 text-base outline-none placeholder:text-muted focus:ring-1 focus:ring-accent";
const labelCls = "mb-1.5 block text-[12px] uppercase tracking-[0.15em] text-muted";

const INTEREST_ICON: Record<InterestKey, LineIconName> = {
  fuel: "car",
  food: "basket",
  lodging: "building",
  shop: "bag",
  cash: "cash",
};

const COUNTRY_CODES = COUNTRIES.map((c) => c.code);
const COUNTRY_EN: Record<string, string> = Object.fromEntries(COUNTRIES.map((c) => [c.code, c.name]));

const GOAL_ICON: Record<CardGoal, LineIconName> = { buy: "map", pro: "wrench", biz: "briefcase" };

/**
 * Мастер карточки (слайс IL). Шаг живёт в адресе (`?step=`), чтобы перезагрузка
 * и ссылка из кабинета открывали тот же шаг; сами поля пишутся существующими
 * дверями профиля.
 */
export function CardWizard({
  locale,
  initialStep,
  goal,
  returnTo,
  done: doneInitial,
  initial,
}: {
  locale: string;
  initialStep: CardStep;
  goal: CardGoal | null;
  returnTo: string | null;
  done: CardStep[];
  initial: Initial;
}) {
  const t = useTranslations("cardWizard");
  // Названия интересов — те же слова, что в разделе «Интересы» (одна вещь — одно имя, BQ).
  const tI = useTranslations("cabinetInterests");
  const [step, setStep] = useState<CardStep | "done">(initialStep);
  const [done, setDone] = useState<Set<CardStep>>(new Set(doneInitial));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const [firstName, setFirstName] = useState(initial.firstName);
  const [username, setUsernameLocal] = useState(initial.username);
  const [image, setImage] = useState(initial.image);
  const [city, setCity] = useState(initial.city);
  const [country, setCountry] = useState(initial.countryCode);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [interests, setInterests] = useState<Record<string, string>>(initial.interests);
  const [limit, setLimit] = useState<number | null>(initial.dailyLimit);
  const [visName, setVisName] = useState<VisibilityLevel>(initial.visName);
  const [visCity, setVisCity] = useState<VisibilityLevel>(initial.visCity);
  const countryName = useCountryName();
  const push = useWebPush();

  const idx = step === "done" ? CARD_STEPS.length : CARD_STEPS.indexOf(step);

  function go(next: CardStep | "done") {
    setError(null);
    setStep(next);
    const url = new URL(window.location.href);
    if (next === "done") url.searchParams.delete("step");
    else url.searchParams.set("step", next);
    window.history.replaceState(null, "", url.toString());
    window.scrollTo({ top: 0 });
  }
  const forward = () => go(CARD_STEPS[idx + 1] ?? "done");
  const markDone = (s: CardStep) => setDone((prev) => new Set(prev).add(s));
  const errText = (reason: string) => (t.has(`error.${reason}`) ? t(`error.${reason}`) : t("error.generic"));

  /** «Далее»: шаг, у которого есть что сохранить, сохраняет и только потом идёт дальше. */
  function next() {
    if (step === "done") return;
    start(async () => {
      if (step === "name") {
        if (!firstName.trim()) return setError(t("error.name_required"));
        if (firstName.trim() !== initial.firstName.trim()) {
          const r = await updateProfile({
            firstName,
            lastName: initial.lastName,
            phone: initial.phone,
            email: initial.email,
          });
          if (!r.ok) return setError(errText(r.reason));
        }
        if (username.trim() && username.trim() !== initial.username) {
          const r = await setUsername(username.trim());
          if (!r.ok) return setError(errText(r.reason));
        }
        markDone("name");
      }
      if (step === "place" && (city.trim() !== initial.city || country !== initial.countryCode)) {
        const r = await savePersonProfilePatch({ city, countryCode: country });
        if (!r.ok) return setError(errText(r.reason));
        if (city.trim() || country) markDone("place");
      }
      if (step === "visibility") {
        const r = await savePersonProfilePatch({ visibility: { name: visName, city: visCity } });
        if (!r.ok) return setError(errText(r.reason));
        markDone("visibility");
      }
      forward();
    });
  }

  async function upload(files: FileList) {
    const file = files[0];
    if (!file) return;
    setError(null);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/account/avatar", { method: "POST", body: form });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string };
    if (!res.ok || !body.url) return setError(errText(body.error ?? "generic"));
    setImage(body.url);
    markDone("photo");
  }

  function locate() {
    setGeoMsg(t("place.locating"));
    if (!("geolocation" in navigator)) return setGeoMsg(t("place.geoUnavailable"));
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const qs = `lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&lang=${locale}`;
        const r = (await fetch(`/api/geo/country?${qs}`).then((x) => x.json()).catch(() => ({}))) as {
          country?: string | null;
          city?: string | null;
        };
        if (!r.country && !r.city) return setGeoMsg(t("place.geoSilent"));
        if (r.city) setCity(r.city);
        if (r.country) setCountry(r.country);
        setGeoMsg(t("place.geoFound"));
      },
      () => setGeoMsg(t("place.geoDenied")),
      { timeout: 10000, maximumAge: 600000 },
    );
  }

  function mark(key: InterestKey, verdict: "LIKE" | "DISLIKE") {
    const nextVerdict = interests[key] === verdict ? null : verdict;
    const nextMap = { ...interests };
    if (nextVerdict) nextMap[key] = nextVerdict;
    else delete nextMap[key];
    setInterests(nextMap);
    setDone((prev) => {
      const copy = new Set(prev);
      if (Object.keys(nextMap).length) copy.add("interests");
      else copy.delete("interests");
      return copy;
    });
    void setInterest(key, nextVerdict);
  }

  function pickLimit(value: number | null) {
    setLimit(value);
    void setNotifyDailyLimit(value == null ? "none" : String(value)).then((r) => {
      if (r.ok) markDone("permissions");
      else setError(errText(r.reason));
    });
  }

  // ——— экран «Готово» ———
  if (step === "done") {
    const missing = CARD_STEPS.filter((s) => !done.has(s));
    // Без цели показываем все три двери: исключать «покупки» за человека нечем.
    const others = CARD_GOALS.filter((g) => g !== goal);
    return (
      <div className="mx-auto flex max-w-[560px] flex-col items-center gap-4 text-center">
        <PersonAvatar image={image} name={firstName} login={username} size={96} />
        <h2 className="text-[26px] font-bold tracking-[-0.02em]">{t("done.title")}</h2>
        <p className="text-muted">
          {missing.length ? t("done.missing", { count: missing.length }) : t("done.complete")}
        </p>
        <div className="flex w-full flex-col gap-3">
          {returnTo ? (
            <Link href={returnTo} className={ADMIN_BUTTON}>
              {t("done.return")}
            </Link>
          ) : null}
          {goal ? (
            <Link href={goalHref(goal, locale)} className={returnTo ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}>
              <LineIcon name={GOAL_ICON[goal]} />
              {t(`goal.${goal}.next`)}
            </Link>
          ) : null}
          <Link href={`/${locale}/cabinet`} className={goal || returnTo ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}>
            {t("done.toCabinet")}
          </Link>
        </div>
        <div className="mt-4 w-full text-start">
          <div className="mb-2 text-[11px] uppercase tracking-[0.24em] text-muted">{t("done.otherDoors")}</div>
          <div className="flex flex-col gap-2">
            {others.map((g) => (
              <Link
                key={g}
                href={goalHref(g, locale)}
                className="flex min-h-[64px] items-center gap-3 rounded-[16px] border border-hairline bg-card px-4 py-3 hover:border-accent/60"
              >
                <span className="text-accent">
                  <LineIcon name={GOAL_ICON[g]} className="h-6 w-6 shrink-0" />
                </span>
                <span className="min-w-0">
                  <b className="block">{t(`goal.${g}.title`)}</b>
                  <span className="text-sm text-muted">{t(`goal.${g}.desc`)}</span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const required = REQUIRED_STEPS.has(step);
  const blocked = step === "name" && !firstName.trim();

  // ——— шаги ———
  let body: React.ReactNode = null;
  if (step === "name") {
    body = (
      <div className="flex flex-col gap-4">
        <label>
          <span className={labelCls}>{t("name.firstName")}</span>
          <input className={fieldCls} value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" />
        </label>
        <label>
          <span className={labelCls}>{t("name.username")}</span>
          <input
            className={fieldCls}
            value={username}
            onChange={(e) => setUsernameLocal(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
          />
          <span className="mt-1.5 block text-[12.5px] text-muted">
            {t("name.publicPage")} <span className="num">trientes.org/{locale}/u/{username || "…"}</span>
          </span>
        </label>
      </div>
    );
  } else if (step === "photo") {
    body = (
      <div className="flex flex-col items-center gap-4">
        <PersonAvatar image={image} name={firstName} login={username} size={112} />
        <FilePicker label={image ? t("photo.replace") : t("photo.pick")} accept="image/png,image/jpeg,image/webp" onFiles={upload} />
        {image ? (
          <button
            type="button"
            className={ADMIN_BUTTON_SECONDARY}
            onClick={() =>
              start(async () => {
                const r = await removeAvatar();
                if (!r.ok) return setError(errText(r.reason));
                setImage(null);
                setDone((prev) => {
                  const copy = new Set(prev);
                  copy.delete("photo");
                  return copy;
                });
              })
            }
          >
            {t("photo.remove")}
          </button>
        ) : (
          <p className="text-[12.5px] text-muted">{t("photo.formats")}</p>
        )}
      </div>
    );
  } else if (step === "place") {
    body = (
      <div className="flex flex-col gap-4">
        <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={locate}>
          <LineIcon name="locate" />
          {t("place.locate")}
        </button>
        <p className="-mt-2 text-[12.5px] text-muted">{geoMsg ?? t("place.locateHint")}</p>
        <label>
          <span className={labelCls}>{t("place.city")}</span>
          <input className={fieldCls} value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" />
        </label>
        <div>
          <span className={labelCls}>{t("place.country")}</span>
          {country ? (
            <div className="flex items-center justify-between gap-3 rounded-[12px] border border-hairline bg-card-alt px-3 py-3">
              <span>{countryName(country)}</span>
              <button type="button" className="text-sm font-semibold text-accent" onClick={() => setCountry("")}>
                {t("place.changeCountry")}
              </button>
            </div>
          ) : (
            <CountryField onPick={setCountry} placeholder={t("place.countryPlaceholder")} />
          )}
        </div>
      </div>
    );
  } else if (step === "interests") {
    const any = Object.keys(interests).length > 0;
    body = (
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {INTEREST_KEYS.map((key) => (
            <div key={key} className="flex flex-col gap-2 rounded-[16px] border border-hairline bg-card p-3">
              <div className="flex items-center gap-2">
                <span className="text-accent">
                  <LineIcon name={INTEREST_ICON[key]} />
                </span>
                <b className="min-w-0 truncate">{tI(`axis.${key}`)}</b>
              </div>
              <div className="flex gap-2">
                {(["LIKE", "DISLIKE"] as const).map((v) => {
                  const look = adminChoiceLook(null, interests[key] === v);
                  return (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={interests[key] === v}
                      className={`${ADMIN_PILL} flex-1 justify-center ${look.className}`}
                      onClick={() => mark(key, v)}
                    >
                      {t(v === "LIKE" ? "interests.like" : "interests.dislike")}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <p className="text-[12.5px] text-muted">{any ? t("interests.savedHint") : t("interests.noneHint")}</p>
      </div>
    );
  } else if (step === "permissions") {
    const pushOn = push.state === "on";
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex gap-3 rounded-[16px] border border-hairline bg-card p-4">
          <span className="text-accent">
            <LineIcon name="bell" className="h-6 w-6 shrink-0" />
          </span>
          <div className="min-w-0 flex-1">
            <b className="block">{t("permissions.push")}</b>
            <span className="text-sm text-muted">{t("permissions.pushWhy")}</span>
            <div className="mt-3">
              {push.state === "unsupported" ? (
                <span className="text-sm text-muted">{t("permissions.pushUnsupported")}</span>
              ) : push.state === "denied" ? (
                <span className="text-sm text-muted">{t("permissions.pushDenied")}</span>
              ) : (
                <button
                  type="button"
                  className={pushOn ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}
                  disabled={push.busy || push.state === "loading"}
                  onClick={async () => {
                    if (await push.toggle(!pushOn)) {
                      if (!pushOn) markDone("permissions");
                    }
                  }}
                >
                  {pushOn ? t("permissions.pushOff") : t("permissions.pushOn")}
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="rounded-[16px] border border-hairline bg-card p-4">
          <b className="block">{t("permissions.limit")}</b>
          <span className="text-sm text-muted">{t("permissions.limitHint")}</span>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {Array.from({ length: DAILY_LIMIT_MAX - DAILY_LIMIT_MIN + 1 }, (_, i) => DAILY_LIMIT_MIN + i).map((n) => {
              const look = adminChoiceLook(null, limit === n);
              return (
                <button key={n} type="button" aria-pressed={limit === n} className={`${ADMIN_PILL} num ${look.className}`} onClick={() => pickLimit(n)}>
                  {n}
                </button>
              );
            })}
            {(() => {
              const look = adminChoiceLook(null, limit == null && done.has("permissions"));
              return (
                <button type="button" className={`${ADMIN_PILL} ${look.className}`} onClick={() => pickLimit(null)}>
                  {t("permissions.noLimit")}
                </button>
              );
            })()}
          </div>
        </div>
      </div>
    );
  } else if (step === "visibility") {
    const showName = visName === "PUBLIC";
    const showCity = visCity === "PUBLIC";
    body = (
      <div className="flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start">
        <div className="flex flex-col gap-4 rounded-[16px] border border-hairline bg-card p-4">
          <div>
            <b>{t("visibility.name")}</b>
            <span className="ms-2 text-sm text-muted">{firstName || "—"}</span>
            <VisibilityPills field="name" value={visName} onChange={setVisName} />
          </div>
          <div>
            <b>{t("visibility.city")}</b>
            <span className="ms-2 text-sm text-muted">{city || "—"}</span>
            <VisibilityPills field="city" value={visCity} onChange={setVisCity} />
          </div>
        </div>
        <div>
          <div className="mb-2 text-[11px] uppercase tracking-[0.24em] text-muted">{t("visibility.preview")}</div>
          <div className="rounded-[16px] border border-hairline bg-card p-4">
            <div className="flex items-center gap-3">
              <PersonAvatar image={image} name={firstName} login={username} size={48} />
              <div className="min-w-0">
                <b className="block truncate">{showName && firstName ? firstName : `@${username}`}</b>
                <span className="block truncate text-sm text-muted">@{username}</span>
              </div>
            </div>
            {showCity && (city || country) ? (
              <div className="mt-3 flex items-center gap-2 text-sm">
                <LineIcon name="pin" />
                {[city, country ? countryName(country) : ""].filter(Boolean).join(", ")}
              </div>
            ) : null}
            <div className="mt-3 flex items-center gap-2 text-[12.5px] text-muted">
              <LineIcon name="shield" />
              {t("visibility.contactsHidden")}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[720px]">
      <div className="mb-2 flex items-center justify-between text-sm text-muted">
        <span>
          {t("stepOf", { n: idx + 1, total: CARD_STEPS.length })}
          {required ? ` · ${t("required")}` : ""}
        </span>
      </div>
      <div className="mb-6 flex gap-1.5" aria-hidden>
        {CARD_STEPS.map((s, i) => (
          <i
            key={s}
            className={`h-1.5 flex-1 rounded-full ${
              done.has(s) ? "bg-accent" : i === idx ? "bg-accent/50" : "bg-hairline"
            }`}
          />
        ))}
      </div>
      <h2 className="text-[24px] font-bold tracking-[-0.02em]">{t(`${step}.title`)}</h2>
      <p className="mb-5 mt-1 text-muted">{t(`${step}.sub`)}</p>
      {body}
      {error ? <p className="mt-4 text-sm text-down">{error}</p> : null}
      <div className="mt-8 flex gap-2">
        {idx > 0 ? (
          <button type="button" className={`${ADMIN_BUTTON_SECONDARY} !w-12 shrink-0`} aria-label={t("back")} onClick={() => go(CARD_STEPS[idx - 1])}>
            <LineIcon name="back" />
          </button>
        ) : null}
        {required ? null : (
          <button type="button" className={`${ADMIN_BUTTON_QUIET} !w-auto shrink-0 !cursor-pointer`} onClick={forward}>
            {t("skip")}
          </button>
        )}
        <button type="button" className={`${ADMIN_BUTTON} flex-1`} disabled={pending || blocked} onClick={next}>
          {idx === CARD_STEPS.length - 1 ? t("finish") : t("next")}
        </button>
      </div>
      {blocked ? <p className="mt-2 text-center text-[12.5px] text-muted">{t("name.why")}</p> : null}
    </div>
  );
}

/** Выбор одной страны по имени — тем же реестром, что везде (`useCountryName`). */
function CountryField({ onPick, placeholder }: { onPick: (code: string) => void; placeholder: string }) {
  const countryName = useCountryName();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const hits = needle
    ? COUNTRY_CODES.filter((c) => countryName(c).toLowerCase().includes(needle) || c.toLowerCase() === needle || (COUNTRY_EN[c] ?? "").toLowerCase().includes(needle)).slice(0, 6)
    : [];
  return (
    <div>
      <input className={fieldCls} value={q} placeholder={placeholder} onChange={(e) => setQ(e.target.value)} />
      {hits.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {hits.map((c) => (
            <button key={c} type="button" className={`${ADMIN_PILL} border-hairline text-foreground`} onClick={() => onPick(c)}>
              {countryName(c)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

