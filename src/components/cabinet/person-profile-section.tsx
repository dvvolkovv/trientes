"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { savePersonProfile } from "@/app/actions/person-profile";
import {
  ADMIN_BUTTON_DANGER,
  ADMIN_BUTTON_SECONDARY,
  saveButtonClass,
} from "@/lib/admin-ui";
import { VisibilityPills } from "@/components/cabinet/visibility-pills";
import { changedPersonFields, type PersonFormDraft } from "@/lib/person/form-diff";
import {
  PERSON_LIMITS,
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
 *
 * Слайс GM (просьба владельца 15.12.2026): уровень выбирается пилюлями в своей
 * строке под полем, а не `<select>`'ом в строке подписи — тот налезал на поле и
 * резал слова; и у кнопок появилась иерархия, а «Сохранить» молчит, пока
 * сохранять нечего.
 */
export function PersonProfileSection({ initial }: { initial: Initial }) {
  const t = useTranslations("cabinet.person");
  const tc = useTranslations("common");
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
  const setLevel = (key: PersonFieldKey, value: VisibilityLevel) =>
    setVisibility((prev) => ({ ...prev, [key]: value }));

  const splitLanguages = (raw: string) => raw.split(/[,\s]+/).filter(Boolean);
  const splitSocials = (raw: string) =>
    raw.split("\n").map((s) => s.trim()).filter(Boolean);
  const splitSkills = (raw: string) => raw.split(",").map((s) => s.trim()).filter(Boolean);

  /**
   * Черновик формы — один на сравнение и на отправку: второй сборщик тех же
   * значений разошёлся бы с первым (урок BX о двух сборках витрины).
   */
  const draft: PersonFormDraft = {
    bio,
    city,
    countryCode,
    languages: splitLanguages(languages),
    socials: splitSocials(socials),
    skills: splitSkills(skills),
    portfolioUrl,
    experience,
    education,
    certificates,
    visibility: visibility as PersonFormDraft["visibility"],
  };

  /** Снимок сохранённого: после удачной записи он догоняет форму, и кнопка снова тихнет. */
  const [savedDraft, setSavedDraft] = useState<PersonFormDraft>(() => ({
    bio: initial.bio,
    city: initial.city,
    countryCode: initial.countryCode,
    languages: initial.languages,
    socials: initial.socials,
    skills: initial.skills,
    portfolioUrl: initial.portfolioUrl,
    experience: initial.experience,
    education: initial.education,
    certificates: initial.certificates,
    visibility: initial.visibility as PersonFormDraft["visibility"],
  }));

  const changed = useMemo(
    () => changedPersonFields(savedDraft, draft),
    // Сравнение дешёвое (десяток строк), но считается на каждый набранный знак —
    // поэтому мемо по самому черновику, а не по полям поимённо.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [savedDraft, JSON.stringify(draft)],
  );
  const dirty = changed.length > 0;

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
        <h3 className="font-semibold">{t(`field.${field}`)}</h3>
        <VisibilityPills field={field} value={level(field)} onChange={(v) => setLevel(field, v)} />
        <div className="mt-4 flex flex-col gap-4">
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
              {/* Удаление — красной обводкой, добавление — серой: прежде обе были
                  оранжевой заливкой, и снос записи кричал так же, как сохранение. */}
              <button type="button" className={ADMIN_BUTTON_DANGER}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                {t("entry.remove")}
              </button>
            </div>
          ))}
          <button type="button" className={ADMIN_BUTTON_SECONDARY}
            onClick={() => setRows([...rows, { ...EMPTY }])}>
            {t("entry.add")}
          </button>
        </div>
      </div>
    );
  }

  function save() {
    if (!dirty) return;
    setMsg(null);
    const sent = draft;
    start(async () => {
      const r = await savePersonProfile({
        bio: sent.bio,
        city: sent.city,
        countryCode: sent.countryCode,
        languages: sent.languages,
        socials: sent.socials.map((url) => ({ url })),
        skills: sent.skills,
        portfolioUrl: sent.portfolioUrl,
        experience: sent.experience,
        education: sent.education,
        certificates: sent.certificates,
        visibility: sent.visibility,
      });
      if (r.ok) setSavedDraft(sent);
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
            <div key={field} className="rounded-[14px] border border-hairline px-3 py-2">
              <span className="text-sm">{t(`field.${field}`)}</span>
              <VisibilityPills field={field} value={level(field)} onChange={(v) => setLevel(field, v)} />
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-6">
          <div>
            <label className={labelCls} htmlFor="person-bio">{t("field.bio")}</label>
            <textarea id="person-bio" className={fieldCls} rows={4} value={bio} maxLength={PERSON_LIMITS.bio}
              placeholder={t("placeholder.bio")} onChange={(e) => setBio(e.target.value)} />
            <VisibilityPills field="bio" value={level("bio")} onChange={(v) => setLevel("bio", v)} />
            <p className="text-[11px] text-muted mt-2">{t("noLinks")}</p>
          </div>

          <div>
            <span className={labelCls}>{t("field.city")}</span>
            <div className="grid grid-cols-3 gap-2">
              <input className={fieldCls + " col-span-2"} value={city} placeholder={t("placeholder.city")}
                onChange={(e) => setCity(e.target.value)} />
              <input className={fieldCls} value={countryCode} placeholder="CZ" maxLength={2}
                onChange={(e) => setCountry(e.target.value.toUpperCase())} />
            </div>
            <VisibilityPills field="city" value={level("city")} onChange={(v) => setLevel("city", v)} />
          </div>

          <div>
            <label className={labelCls} htmlFor="person-langs">{t("field.languages")}</label>
            <input id="person-langs" className={fieldCls} value={languages} placeholder="ru, cs, en"
              onChange={(e) => setLanguages(e.target.value)} />
            <VisibilityPills field="languages" value={level("languages")} onChange={(v) => setLevel("languages", v)} />
          </div>

          <div>
            <label className={labelCls} htmlFor="person-socials">{t("field.socials")}</label>
            <textarea id="person-socials" className={fieldCls} rows={3} value={socials}
              placeholder={"https://t.me/..."} onChange={(e) => setSocials(e.target.value)} />
            <VisibilityPills field="socials" value={level("socials")} onChange={(v) => setLevel("socials", v)} />
          </div>

          <div>
            <label className={labelCls} htmlFor="person-skills">{t("field.skills")}</label>
            <input id="person-skills" className={fieldCls} value={skills} placeholder={t("placeholder.skills")}
              onChange={(e) => setSkills(e.target.value)} />
            <VisibilityPills field="skills" value={level("skills")} onChange={(v) => setLevel("skills", v)} />
          </div>

          <div>
            <label className={labelCls} htmlFor="person-portfolio">{t("field.portfolio")}</label>
            <input id="person-portfolio" className={fieldCls} value={portfolioUrl} placeholder="https://..."
              onChange={(e) => setPortfolio(e.target.value)} />
            <VisibilityPills field="portfolio" value={level("portfolio")} onChange={(v) => setLevel("portfolio", v)} />
          </div>
        </div>
      </div>

      <Entries field="experience" rows={experience} setRows={setExperience} />
      <Entries field="education" rows={education} setRows={setEducation} />
      <Entries field="certificates" rows={certificates} setRows={setCertificates} />

      <div className="flex flex-col gap-2">
        {/* Кнопка на месте всегда: исчезнувшая читается как поломка (правило BG).
            Пока менять нечего — она тихая, и рядом сказано, что всё сохранено. */}
        <button
          type="button"
          className={saveButtonClass(dirty && !pending)}
          disabled={pending || !dirty}
          onClick={save}
        >
          {pending ? t("saving") : dirty ? tc("saveChanges") : t("save")}
        </button>
        {/* Один факт — одна строка (правило CV): «сохранено только что» и
            «менять нечего» — одно и то же состояние, и печатать их рядом
            значило бы сказать человеку дважды. */}
        {dirty ? (
          <p className="text-[13px] text-muted">
            {t("changedList", { fields: changed.map((f) => t(`field.${f}`)).join(", ") })}
          </p>
        ) : (
          <p className="text-[13px] text-muted">
            <span className="text-up">✓</span> {msg?.ok ? msg.text : tc("allSaved")}
          </p>
        )}
        {msg && !msg.ok && <p className="text-sm text-danger">{msg.text}</p>}
        {initial.username && (
          <Link href={`/${locale}/u/${initial.username}`} className={ADMIN_BUTTON_SECONDARY}>
            {t("openPublic")}
          </Link>
        )}
      </div>
    </section>
  );
}
