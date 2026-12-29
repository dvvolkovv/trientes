"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { approveRubricProposal, rejectRubricProposal } from "@/app/actions/rubric-proposals";
import { findRubricById, pathOf, type RubricNode } from "@/lib/rubrics/tree";
import { suggestSlug } from "@/lib/rubrics/proposals";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";

export type ProposalRow = {
  id: string;
  name: string;
  nameLang: string;
  parentId: string;
  createdAt: string;
  supports: { note: string | null; productId: string | null; company: { id: string; displayName: string } }[];
};
export type DecidedRow = { id: string; name: string; status: string; decisionReason: string | null; parentId: string; supporters: number };

/**
 * Очередь предложений веток (слайс JS). Своей очереди дел у неё нет — справочник ведёт
 * владелец (решение DX), и решение тут одно, без переписки и двух подписей.
 */
export function RubricProposals({
  tree,
  locale,
  pending,
  decided,
}: {
  tree: RubricNode[];
  locale: string;
  pending: ProposalRow[];
  decided: DecidedRow[];
}) {
  const t = useTranslations("admin.rubrics.proposals");
  const where = (id: string) => {
    const node = findRubricById(tree, id);
    return node ? pathOf(tree, node, locale).join(" › ") : "—";
  };
  return (
    <section className="mb-10 space-y-3">
      <h2 className="text-[20px] font-bold">{t("title", { count: pending.length })}</h2>
      <p className="text-[13px] text-muted">{t("intro")}</p>
      {pending.length === 0 ? <p className="text-[13px] text-muted">{t("empty")}</p> : null}
      {pending.map((p) => (
        <Row key={p.id} p={p} where={where(p.parentId)} parentSlug={findRubricById(tree, p.parentId)?.slug ?? "new"} />
      ))}
      {decided.length ? (
        <details className="rounded-[18px] border border-hairline p-3">
          <summary className="cursor-pointer text-[13px] font-semibold">{t("decidedTitle", { count: decided.length })}</summary>
          <ul className="mt-2 space-y-1 text-[12.5px]">
            {decided.map((d) => (
              <li key={d.id} className="break-words">
                <b>{d.name}</b> · {where(d.parentId)} · {t(`status.${d.status}`)} · {t("asked", { count: d.supporters })}
                {d.decisionReason ? ` · ${d.decisionReason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function Row({ p, where, parentSlug }: { p: ProposalRow; where: string; parentSlug: string }) {
  const t = useTranslations("admin.rubrics.proposals");
  const router = useRouter();
  const [slug, setSlug] = useState(() => suggestSlug(p.nameLang === "en" ? p.name : "", parentSlug));
  const [nameEn, setNameEn] = useState(p.nameLang === "en" ? p.name : "");
  const [nameLocal, setNameLocal] = useState(p.name);
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"approve" | "reject" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; reason?: string; moved?: number }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        setMsg({ ok: true, text: mode === "approve" ? t("approved", { count: r.moved ?? 0 }) : t("rejected") });
        router.refresh();
      } else setMsg({ ok: false, text: t.has(`error.${r.reason}`) ? t(`error.${r.reason}`) : t("error.generic") });
    });

  return (
    <article className="space-y-2 rounded-[18px] border border-hairline bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <b className="min-w-0 break-words text-[15px]">{p.name}</b>
        <span className="text-[12px] text-muted">{t("asked", { count: p.supports.length })}</span>
      </div>
      <p className="text-[12.5px] text-muted break-words">{t("where", { path: where })}</p>
      <ul className="space-y-1 text-[12.5px]">
        {p.supports.map((s, i) => (
          <li key={i} className="break-words">
            <b>{s.company.displayName}</b>
            {s.note ? ` — ${s.note}` : ""}
          </li>
        ))}
      </ul>
      {msg ? (
        <p role="status" className={`text-[12.5px] font-semibold ${msg.ok ? "text-success" : "text-danger"}`}>
          {msg.text}
        </p>
      ) : null}
      {mode === "approve" ? (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-[12px] text-muted">{t("nameEn")}</span>
            <input
              value={nameEn}
              onChange={(e) => {
                setNameEn(e.target.value);
                setSlug(suggestSlug(e.target.value, parentSlug));
              }}
              className={INPUT}
            />
          </label>
          {p.nameLang !== "en" ? (
            <label className="block space-y-1">
              <span className="text-[12px] text-muted">{t("nameLocal", { lang: p.nameLang })}</span>
              <input value={nameLocal} onChange={(e) => setNameLocal(e.target.value)} className={INPUT} />
            </label>
          ) : null}
          <label className="block space-y-1">
            <span className="text-[12px] text-muted">{t("slug")}</span>
            <input value={slug} onChange={(e) => setSlug(e.target.value)} className={`${INPUT} num`} />
          </label>
          <p className="text-[12px] text-muted">{t("approveHint")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              className={ADMIN_BUTTON}
              disabled={pending || !nameEn.trim()}
              onClick={() => run(() => approveRubricProposal(p.id, { slug, nameEn, nameLocal }))}
            >
              {t("confirmApprove")}
            </button>
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setMode(null)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : mode === "reject" ? (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-[12px] text-muted">{t("reason")}</span>
            <textarea value={reason} rows={2} onChange={(e) => setReason(e.target.value)} className={INPUT} />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              className={ADMIN_BUTTON_DANGER}
              disabled={pending}
              onClick={() => run(() => rejectRubricProposal(p.id, reason))}
            >
              {t("confirmReject")}
            </button>
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setMode(null)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" className={ADMIN_BUTTON} onClick={() => setMode("approve")}>
            {t("approve")}
          </button>
          <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setMode("reject")}>
            {t("reject")}
          </button>
        </div>
      )}
    </article>
  );
}
