"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER } from "@/lib/admin-ui";
import { decideBooksProposal } from "@/app/actions/books-packs";
import { useCountryName } from "@/components/common/country-names";
import type { BooksLabel, BooksParam, BooksProposal } from "@/lib/books/admin";

/**
 * Предложения налоговых консультантов в общий пакет страны (слайс LC). Похожие уже
 * слиты сервисом: у строки — сколько консультантов за неё. Принять — значение встаёт
 * подсказкой пакета и снимает подпись консультанта пакета; отклонить — с причиной,
 * её прочитает предложивший в своей панели.
 */

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
const pick = (l: BooksLabel, locale: string) => (locale === "ru" ? l.ru : l.en);

function Row({ p, label, locale }: { p: BooksProposal; label: string; locale: string }) {
  const t = useTranslations("admin.booksProposals");
  const name = useCountryName();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const decide = (accept: boolean) => start(async () => {
    const r = await decideBooksProposal({ id: p.id, accept, reason: accept ? undefined : reason });
    setMsg({ ok: r.ok, text: r.ok ? t(accept ? "accepted" : "rejected") : t("error", { code: r.code }) });
    if (r.ok) router.refresh();
  });
  let host = "";
  try { host = p.source ? new URL(p.source).hostname : ""; } catch { host = ""; }
  return (
    <div className="border border-hairline rounded-xl p-4 min-w-0 flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="font-semibold">{p.country}{name(p.country) !== p.country ? ` · ${name(p.country)}` : ""} · {label}</div>
        <div className="text-[12px] text-muted">{t("backers", { count: p.backers })}</div>
      </div>
      <pre className="num text-[13px] whitespace-pre-wrap break-words bg-card border border-hairline rounded-md p-2">{p.text}</pre>
      {p.source && <p className="text-[13px] text-muted min-w-0 break-words">{t("source")}: <a className="underline num" href={p.source} target="_blank" rel="noopener noreferrer nofollow">{host}</a></p>}
      {p.note && <p className="text-[13px]">{p.note}</p>}
      <p className="text-[13px] text-muted">{t("by", { who: p.proposed_by.name })}{p.supports.length ? ` · ${t("confirmedBy", { who: p.supports.map((s) => s.name).join(", ") })}` : ` · ${t("noConfirm")}`}</p>
      <div className="flex flex-col gap-2">
        <button type="button" className={ADMIN_BUTTON} disabled={busy} onClick={() => decide(true)}>{t("accept")}</button>
        <label className="flex flex-col gap-1"><span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("reason")}</span>
          <input className={INPUT} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="button" className={ADMIN_BUTTON_DANGER} disabled={busy || reason.trim().length < 3} onClick={() => decide(false)}>{t("reject")}</button>
        {reason.trim().length < 3 && <span className="text-[12px] text-muted">{t("reasonHint")}</span>}
      </div>
      {msg && <p className={`text-[13px] ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}

export function BooksProposals({ proposals, params, locale }: { proposals: BooksProposal[]; params: BooksParam[]; locale: string }) {
  const t = useTranslations("admin.booksProposals");
  const label = (k: string) => { const p = params.find((x) => x.key === k); return p ? pick(p.label, locale) : k; };
  return (
    <section className="flex flex-col gap-3 mb-8" id="proposals">
      <h2 className="text-xl font-semibold">{t("title")}</h2>
      <p className="text-muted text-[13px]">{t("intro")}</p>
      {proposals.length ? proposals.map((p) => <Row key={p.id} p={p} label={label(p.key)} locale={locale} />) : <p className="text-muted">{t("empty")}</p>}
    </section>
  );
}
