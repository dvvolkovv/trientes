"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook, saveButtonClass } from "@/lib/admin-ui";
import { saveBooksPackValue, verifyBooksPack, type PackResult } from "@/app/actions/books-packs";
import { useCountryName } from "@/components/common/country-names";
import type { BooksLabel, BooksPacksView, BooksParam, BooksPackValue } from "@/lib/books/admin";

/**
 * Подсказки страновых пакетов Trientes Books (слайс KM). Слова параметров приходят из
 * сервиса (`label.en/ru`) — второго словаря тех же ключей на сайте нет. Правка значения
 * снимает подпись консультанта: он подписывал другое.
 */

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";

const pick = (l: BooksLabel, locale: string) => (locale === "ru" ? l.ru : l.en);

function useErr() {
  const t = useTranslations("admin.booksPacks");
  return (r: PackResult) => (r.ok ? t("saved") : r.line ? t("errorLine", { line: r.line, code: r.code }) : t("error", { code: r.code }));
}

function ParamRow({ param, entry, country, currency, locale, help }: { param: BooksParam; entry: BooksPackValue | undefined; country: string; currency: string; locale: string; help: BooksPacksView["help"] }) {
  const t = useTranslations("admin.booksPacks");
  const router = useRouter();
  const err = useErr();
  const noteLoc = locale === "ru" ? "ru" : "en";
  const [init, setSaved] = useState({ text: entry?.text ?? "", source: entry?.source ?? "", note: entry?.note?.[noteLoc] ?? "" });
  const [v, setV] = useState(init);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const dirty = v.text !== init.text || v.source !== init.source || v.note !== init.note;
  const run = (text: string | null) => start(async () => {
    const r = await saveBooksPackValue({ country, key: param.key, text, source: v.source, note: v.note, noteLocale: noteLoc, currency });
    setMsg({ ok: r.ok, text: err(r) });
    if (r.ok) {
      // Строка не перерисовывается заново (иначе пропало бы «Сохранено»): то, что
      // записано, и есть новое исходное значение.
      const next = text === null ? { text: "", source: "", note: "" } : v;
      setSaved(next); setV(next);
      router.refresh();
    }
  });
  const multi = param.type === "rates" || param.type === "brackets" || param.type === "list" || param.type === "text";
  return (
    <div className="border border-hairline rounded-xl p-4 min-w-0" id={param.key}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <div className="font-semibold">{pick(param.label, locale)}</div>
        <div className="text-[12px] text-muted num">{param.key}</div>
      </div>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 min-w-0">
          <span className={LABEL}>{t("value")}</span>
          {param.type === "choice" || param.type === "bool" ? (
            <select className={INPUT} value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })}>
              <option value="">{t("empty")}</option>
              {(param.type === "bool" ? [{ value: "yes", label: { en: "yes", ru: "да" } }, { value: "no", label: { en: "no", ru: "нет" } }] : param.options ?? []).map((o) => (
                <option key={o.value} value={o.value}>{pick(o.label, locale)}</option>
              ))}
            </select>
          ) : multi ? (
            <textarea className={INPUT} rows={param.type === "text" ? 2 : 5} value={v.text} placeholder={t("empty")} onChange={(e) => setV({ ...v, text: e.target.value })} />
          ) : (
            <input className={INPUT} inputMode="decimal" value={v.text} placeholder={t("empty")} onChange={(e) => setV({ ...v, text: e.target.value })} />
          )}
          {param.type === "rates" && <span className="text-[12px] text-muted">{pick(help.rates, locale)}</span>}
          {param.type === "list" && <span className="text-[12px] text-muted">{pick(help.list, locale)}</span>}
          {param.type === "money" && <span className="text-[12px] text-muted num">{currency}</span>}
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className={LABEL}>{t("source")}</span>
          <input className={INPUT} value={v.source} inputMode="url" onChange={(e) => setV({ ...v, source: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 min-w-0">
          <span className={LABEL}>{t("note")}</span>
          <textarea className={INPUT} rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={saveButtonClass(dirty && !!v.text.trim())} disabled={busy || !dirty || !v.text.trim()} onClick={() => run(v.text)}>{t("save")}</button>
          {entry && <button type="button" className={ADMIN_BUTTON_DANGER} disabled={busy} onClick={() => run(null)}>{t("clear")}</button>}
        </div>
        {msg && <p className={`text-[13px] ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
      </div>
    </div>
  );
}

export function BooksPacks({ view, country, locale }: { view: BooksPacksView; country: string; locale: string }) {
  const t = useTranslations("admin.booksPacks");
  const name = useCountryName();
  const router = useRouter();
  const err = useErr();
  const pack = view.packs.find((p) => p.country === country) ?? null;
  const [currency, setCurrency] = useState(pack?.currency ?? "");
  const [code, setCode] = useState("");
  const [by, setBy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const verify = (who: string | null) => start(async () => {
    const r = await verifyBooksPack({ country, verifiedBy: who });
    setMsg({ ok: r.ok, text: err(r) });
    if (r.ok) { setBy(""); router.refresh(); }
  });
  const base = `/${locale}/admin/country-profiles/books`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        {view.packs.map((p) => (
          <Link key={p.country} href={`${base}?c=${p.country}`} className={`${ADMIN_PILL} ${adminChoiceLook(null, p.country === country).className}`}>
            {p.country} · {Object.keys(p.values).length}{p.status === "VERIFIED" ? " ✓" : ""}
          </Link>
        ))}
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (/^[A-Za-z]{2}$/.test(code)) router.push(`${base}?c=${code.toUpperCase()}`); }}>
        <label className="flex flex-col gap-1"><span className={LABEL}>{t("newCountry")}</span>
          <input className={`${INPUT} w-24`} maxLength={2} value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <button type="submit" className={ADMIN_BUTTON_SECONDARY}>{t("open")}</button>
      </form>

      <section className="border border-hairline rounded-xl p-4 flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{country} · {name(country)}</h2>
        {pack ? (
          <>
            <p className={pack.status === "VERIFIED" ? "text-success" : "text-danger"}>{pack.status === "VERIFIED" ? t("statusVerified", { by: pack.verified_by ?? "" }) : t("statusDraft")}</p>
            <p className="text-muted text-[13px]">{t("checkedOn", { date: pack.checked_on })}{pack.edited_by ? ` · ${t("editedBy", { who: pack.edited_by })}` : ""} · {t("params", { count: Object.keys(pack.values).length })}</p>
          </>
        ) : null}
        <label className="flex flex-col gap-1 max-w-48"><span className={LABEL}>{t("currency")}</span>
          <input className={INPUT} maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></label>
        {pack && (pack.status === "VERIFIED" ? (
          <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={busy} onClick={() => verify(null)}>{t("unverify")}</button>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 grow min-w-0"><span className={LABEL}>{t("verifyBy")}</span>
              <input className={INPUT} maxLength={120} value={by} onChange={(e) => setBy(e.target.value)} /></label>
            <button type="button" className={ADMIN_BUTTON} disabled={busy || by.trim().length < 3} onClick={() => verify(by)}>{t("verify")}</button>
          </div>
        ))}
        <p className="text-[12px] text-muted">{t("verifyHint")}</p>
        {msg && <p className={`text-[13px] ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
      </section>

      {view.groups.map((g) => (
        <section key={g.key} className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{pick(g.label, locale)}</h2>
          {view.params.filter((p) => p.group === g.key).map((p) => (
            <ParamRow key={`${country}-${p.key}`} param={p} entry={pack?.values[p.key]} country={country} currency={currency} locale={locale} help={view.help} />
          ))}
        </section>
      ))}
    </div>
  );
}
