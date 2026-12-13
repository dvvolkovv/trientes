"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { savePersonProfile } from "@/app/actions/person-profile";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import {
  PERSON_LIMITS,
  VISIBILITY_LEVELS,
  defaultLevel,
  levelOf,
  type CvEntry,
  type PersonFieldKey,
  type VisibilityLevel,
} from "@/lib/person/profile";

const fieldCls =
  "w-full bg-card-alt border border-hairline rounded-md px-3 py-2 text-sm placeholder:text-muted focus:ring-1 focus:ring-accent outline-none";
const labelCls = "text-[12px] uppercase tracking-[0.15em] text-muted mb-1 block";

type Initial = {
  bio: string;
  city: string;
  countryCode: string;
  languages: string[];
  socials: string[];
  experience: CvEntry[];
  education: CvEntry[];
  skills: string[];
  certificates: CvEntry[];
  portfolioUrl: string;
  visibility: Record<string, string>;
  username: string;
};

const EMPTY: CvEntry = { title: "", org: "", from: "", to: "", note: "" };

/**
 * «О себе и резюме» — публичная сторона человека и уровень видимости каждого
 * поля (ТЗ универсального профиля).
 *
 * Уровень стоит **рядом с полем**, а не отдельным списком настроек приватности:
 * человек решает про это поле, глядя на него. Личные данные (имя, почта,
 * телефон, аватар) здесь не правятся — они в «Ваших данных» выше, и второй их
 * редактор означал бы второго автора (правило BI); здесь у них только уровень.
 */
export function PersonProfileSection({ initial }: { initial: Initial }) {
  const t = useTranslations("cabinet.person");
  const locale = useLocale();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [bio, setBio] = useState(initial.bio);
  const [city, setCity] = useState(initial.city);
  const [countryCode, setCountry] = useState(initial.countryCode);
  const [languages, setLanguages] = useState(initial.languages.join(", "));
  const [socials, setSocials] = useState(initial.socials.join("\n"));
  const [skills, setSkills] = useState(initial.skills.join(", "));
  const [portfolioUrl, setPortfolio] = useState(initial.portfolioUrl);
  const [experience, setExperience] = useState<CvEntry[]>(initial.experience);
  const [education, setEducation] = useState<CvEntry[]>(initial.education);
  const [certificates, setCertificates] = useState<CvEntry[]>(initial.certificates);
  const [visibility, setVisibility] = useState<Record<string, string>>(initial.visibility);

  const level = (key: PersonFieldKey): VisibilityLevel => levelOf(visibility, key);
  const setLevel = (key: PersonFieldKey, value: string) =>
    setVisibility((prev) => ({ ...prev, [key]: value }));

  function Level({ field }: { field: PersonFieldKey }) {
    return (
      <select
        aria-label={t("levelFor", { field: t(`field.${field}`) })}
        className="bg-card-alt border border-hairline rounded-md px-2 py-1 text-[12px] w-[8.5rem] max-w-full"
        value={level(field)}
        onChange={(e) => setLevel(field, e.target.value)}
      >
        {VISIBILITY_LEVELS.map((lv) => (
          <option key={lv} value={lv}>
            {t(`level.${lv}`)}
          </option>
        ))}
      </select>
    );
  }

  function Entries({
    field,
    rows,
    setRows,
  }: {
    field: PersonFieldKey;
    rows: CvEntry[];
    setRows: (next: CvEntry[]) => void;
  }) {
    const patch = (i: number, part: Partial<CvEntry>) =>
      setRows(rows.map((row, j) => (i === j ? { ...row, ...part } : row)));
    return (
      <div className="rounded-[20px] border border-hairline bg-card p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-semibold">{t(`field.${field}`)}</h3>
          <Level field={field} />
        </div>
        <div className="flex flex-col gap-4">
          {rows.map((row, i) => (
            <div key={i} className="flex flex-col gap-2 border-t border-hairline pt-3 first:border-0 first:pt-0">
              <input className={fieldCls} value={row.title} placeholder={t("entry.title")}
                onChange={(e) => patch(i, { title: e.target.value })} />
              <input className={fieldCls} value={row.org} placeholder={t("entry.org")}
                onChange={(e) => patch(i, { org: e.target.value })} />
              <div className="grid grid-cols-2 gap-2">
                <input className={fieldCls} value={row.from} placeholder={t("entry.from")}
                  onChange={(e) => patch(i, { from: e.target.value })} />
                <input className={fieldCls} value={row.to} placeholder={t("entry.to")}
                  onChange={(e) => patch(i, { to: e.target.value })} />
              </div>
              <textarea className={fieldCls} rows={2} value={row.note} placeholder={t("entry.note")}
                onChange={(e) => patch(i, { note: e.target.value })} />
              <button type="button" className={ADMIN_BUTTON + " w-auto px-4"}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                {t("entry.remove")}
              </button>
            </div>
          ))}
          <button type="button" className={ADMIN_BUTTON + " w-auto px-4"}
            onClick={() => setRows([...rows, { ...EMPTY }])}>
            {t("entry.add")}
          </button>
        </div>
      </div>
    );
  }

  function save() {
    setMsg(null);
    start(async () => {
      const r = await savePersonProfile({
        bio,
        city,
        countryCode,
        languages: languages.split(/[,\s]+/).filter(Boolean),
        socials: socials.split("\n").map((s) => s.trim()).filter(Boolean).map((url) => ({ url })),
        skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
        portfolioUrl,
        experience,
        education,
        certificates,
        visibility,
      });
      setMsg(r.ok ? { ok: true, text: t("saved") } : { ok: false, text: t(`errors.${r.reason}`) });
    });
  }

  return (
    <section id="person" className="scroll-mt-24 flex flex-col gap-4">
      <div className="rounded-[20px] border border-hairline bg-card p-6 md:p-8">
        <h3 className="font-semibold mb-1">{t("title")}</h3>
        <p className="text-[13px] text-muted mb-1">{t("intro")}</p>
        <p className="text-[12px] text-muted mb-4">{t("levelsHint")}</p>

        {/* Уровни полей, которые правятся выше, в «Ваших данных»: здесь только
            видимость — редактор у них один. */}
        <div className="grid sm:grid-cols-2 gap-3 mb-6">
          {(["photo", "name", "email", "phone"] as PersonFieldKey[]).map((field) => (
            <div key={field} className="flex flex-wrap items-center justify-between gap-2 border border-hairline rounded-md px-3 py-2">
              <span className="text-sm min-w-0">{t(`field.${field}`)}</span>
              <Level field={field} />
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className={labelCls} htmlFor="person-bio">{t("field.bio")}</label>
              <Level field="bio" />
            </div>
            <textarea id="person-bio" className={fieldCls} rows={4} value={bio} maxLength={PERSON_LIMITS.bio}
              placeholder={t("placeholder.bio")} onChange={(e) => setBio(e.target.value)} />
            <p className="text-[11px] text-muted mt-1">{t("noLinks")}</p>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={labelCls}>{t("field.city")}</span>
              <Level field="city" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input className={fieldCls + " col-span-2"} value={city} placeholder={t("placeholder.city")}
                onChange={(e) => setCity(e.target.value)} />
              <input className={fieldCls} value={countryCode} placeholder="CZ" maxLength={2}
                onChange={(e) => setCountry(e.target.value.toUpperCase())} />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className={labelCls} htmlFor="person-langs">{t("field.languages")}</label>
              <Level field="languages" />
            </div>
            <input id="person-langs" className={fieldCls} value={languages} placeholder="ru, cs, en"
              onChange={(e) => setLanguages(e.target.value)} />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className={labelCls} htmlFor="person-socials">{t("field.socials")}</label>
              <Level field="socials" />
            </div>
            <textarea id="person-socials" className={fieldCls} rows={3} value={socials}
              placeholder={"https://t.me/..."} onChange={(e) => setSocials(e.target.value)} />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className={labelCls} htmlFor="person-skills">{t("field.skills")}</label>
              <Level field="skills" />
            </div>
            <input id="person-skills" className={fieldCls} value={skills} placeholder={t("placeholder.skills")}
              onChange={(e) => setSkills(e.target.value)} />
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className={labelCls} htmlFor="person-portfolio">{t("field.portfolio")}</label>
              <Level field="portfolio" />
            </div>
            <input id="person-portfolio" className={fieldCls} value={portfolioUrl} placeholder="https://..."
              onChange={(e) => setPortfolio(e.target.value)} />
          </div>
        </div>
      </div>

      <Entries field="experience" rows={experience} setRows={setExperience} />
      <Entries field="education" rows={education} setRows={setEducation} />
      <Entries field="certificates" rows={certificates} setRows={setCertificates} />

      <div className="flex flex-col gap-2">
        <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={save}>
          {pending ? t("saving") : t("save")}
        </button>
        {msg && (
          <p className={"text-sm " + (msg.ok ? "text-accent" : "text-danger")}>{msg.text}</p>
        )}
        {initial.username && (
          <Link href={`/${locale}/u/${initial.username}`} className={ADMIN_BUTTON + " border border-hairline"}>
            {t("openPublic")}
          </Link>
        )}
      </div>
    </section>
  );
}
