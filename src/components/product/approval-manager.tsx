"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  decideBlockChange,
  revokeBlockApprover,
  setBlockApprover,
  withdrawBlockChange,
} from "@/app/actions/product-approval";
import { PRODUCT_BLOCKS } from "@/lib/products/blocks";
import { MAX_STEPS, fieldLabelKey } from "@/lib/products/approval";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";

export type ApproverCard = {
  id: string;
  username: string | null;
  name: string | null;
  block: string;
  step: number;
  selfApprove: boolean;
  expiresAt: string | null;
  live: boolean;
  revokeReason: string | null;
};

export type ChangeCard = {
  id: string;
  block: string;
  status: string;
  step: number;
  steps: number[];
  fields: string[];
  patch: { field: string; before: string; after: string }[];
  decisions: { step: number; name: string; at: string; decision: string; comment: string | null }[];
  comment: string | null;
  authorName: string;
  createdAt: string;
  /** Может ли смотрящий решить её сейчас, и если нет — почему (своими словами). */
  canDecide: boolean;
  blockedBy: string | null;
  isAuthor: boolean;
  noDecider: boolean;
};

/**
 * Согласование блоков паспорта глазами предприятия (ТЗ WPP 13.3), слайс EE.
 *
 * Правило одно и живёт на сервере (`canDecide`), а экран лишь рисует то, что оно решило:
 * вторая копия правила в браузере разошлась бы с первой (урок BF и BX). Кнопки, которых
 * нажать нельзя, не рисуются вовсе, а причина сказана словами (правило BI).
 */
export function ApprovalManager({
  companyId,
  productId,
  approvers,
  changes,
  canAssign,
}: {
  companyId: string;
  productId: string;
  approvers: ApproverCard[];
  changes: ChangeCard[];
  canAssign: boolean;
}) {
  const t = useTranslations("cabinetProducts.approval");
  const tb = useTranslations("cabinetProducts.blocks");
  // Подписи полей берём из того же набора, которым читается история паспорта: второй
  // список тех же слов разошёлся бы с первым (граница — `tests/product-edit-labels`).
  const tField = useTranslations("cabinetProducts.field");
  const tf = (field: string) => tField(fieldLabelKey(field) as never);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [block, setBlock] = useState<string>(PRODUCT_BLOCKS[1]);
  const [step, setStep] = useState(1);
  const [selfApprove, setSelfApprove] = useState(false);
  const [days, setDays] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [returning, setReturning] = useState<string | null>(null);
  const [comment, setComment] = useState("");

  function run(fn: () => Promise<{ ok: boolean; reason?: string } | undefined>, done?: () => void) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r?.ok) {
        done?.();
        router.refresh();
      } else setError(r?.reason ?? "failed");
    });
  }

  const pendingChanges = changes.filter((c) => c.status === "PENDING");
  const closedChanges = changes.filter((c) => c.status !== "PENDING");

  return (
    <div className="space-y-6">
      {error ? <p className="text-sm font-semibold text-red-600">{t(`error.${error}`)}</p> : null}

      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t("queueTitle")}</h2>
        {pendingChanges.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("queueEmpty")}</p>
        ) : null}
        {pendingChanges.map((c) => (
          <article key={c.id} className="space-y-3 rounded-xl border border-border bg-card p-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold">{tb(c.block)}</p>
              <p className="text-xs text-muted-foreground">
                {t("changeMeta", {
                  author: c.authorName,
                  at: c.createdAt,
                  step: c.step,
                  total: c.steps.length || 1,
                })}
              </p>
            </div>
            <dl className="space-y-2 text-sm">
              {c.patch.map((p) => (
                <div key={p.field} className="rounded-lg bg-muted/40 p-2">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {tf(p.field)}
                  </dt>
                  <dd className="break-words text-xs text-muted-foreground line-through">{p.before || "—"}</dd>
                  <dd className="break-words text-sm">{p.after || "—"}</dd>
                </div>
              ))}
            </dl>
            {c.decisions.length > 0 ? (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {c.decisions.map((d, i) => (
                  <li key={i}>
                    {t(`decision.${d.decision}`)} · {t("stepNo", { step: d.step })} · {d.name} · {d.at}
                    {d.comment ? ` · ${d.comment}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
            {c.canDecide ? (
              returning === c.id ? (
                <div className="space-y-2">
                  <label className="block text-sm font-semibold" htmlFor={`cmt-${c.id}`}>
                    {t("commentLabel")}
                  </label>
                  <textarea
                    id={`cmt-${c.id}`}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    rows={3}
                    className="w-full rounded-lg border border-border bg-background p-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={pending}
                    className={ADMIN_BUTTON_DANGER}
                    onClick={() =>
                      run(() => decideBlockChange(c.id, "CHANGES_REQUESTED", comment), () => {
                        setReturning(null);
                        setComment("");
                      })
                    }
                  >
                    {t("returnConfirm")}
                  </button>
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setReturning(null)}>
                    {t("cancel")}
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={pending}
                    className={ADMIN_BUTTON}
                    onClick={() => run(() => decideBlockChange(c.id, "APPROVED"))}
                  >
                    {c.step === (c.steps[c.steps.length - 1] ?? c.step) ? t("approveLock") : t("approveStep")}
                  </button>
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setReturning(c.id)}>
                    {t("returnStart")}
                  </button>
                </div>
              )
            ) : (
              <p className="text-xs text-muted-foreground">{t(`blocked.${c.blockedBy ?? "not_approver"}`)}</p>
            )}
            {c.noDecider ? <p className="text-xs font-semibold text-amber-600">{t("noDecider")}</p> : null}
            {c.isAuthor ? (
              <button
                type="button"
                disabled={pending}
                className={ADMIN_BUTTON_SECONDARY}
                onClick={() => run(() => withdrawBlockChange(c.id))}
              >
                {t("withdraw")}
              </button>
            ) : null}
          </article>
        ))}
      </section>

      {canAssign ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">{t("approversTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("approversHint")}</p>
          {approvers.length === 0 ? <p className="text-sm text-muted-foreground">{t("approversEmpty")}</p> : null}
          {approvers.map((a) => (
            <article key={a.id} className="space-y-2 rounded-xl border border-border bg-card p-4">
              <p className="text-sm font-semibold">
                {a.name ?? (a.username ? `@${a.username}` : "—")} · {tb(a.block)}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("stepNo", { step: a.step })}
                {a.expiresAt ? ` · ${t("until", { date: a.expiresAt })}` : ""}
                {a.selfApprove ? ` · ${t("selfApproveOn")}` : ""}
                {a.live ? "" : ` · ${t("notLive")}`}
              </p>
              {a.revokeReason ? (
                <p className="text-xs text-muted-foreground">{t("revokedReason", { reason: a.revokeReason })}</p>
              ) : null}
              {a.live ? (
                revoking === a.id ? (
                  <div className="space-y-2">
                    <label className="block text-sm font-semibold" htmlFor={`rsn-${a.id}`}>
                      {t("revokeReasonLabel")}
                    </label>
                    <input
                      id={`rsn-${a.id}`}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="w-full rounded-lg border border-border bg-background p-2 text-sm"
                    />
                    <button
                      type="button"
                      disabled={pending}
                      className={ADMIN_BUTTON_DANGER}
                      onClick={() =>
                        run(() => revokeBlockApprover(companyId, productId, a.id, reason), () => {
                          setRevoking(null);
                          setReason("");
                        })
                      }
                    >
                      {t("revokeConfirm")}
                    </button>
                    <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setRevoking(null)}>
                      {t("cancel")}
                    </button>
                  </div>
                ) : (
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setRevoking(a.id)}>
                    {t("revokeStart")}
                  </button>
                )
              ) : null}
            </article>
          ))}

          <form
            className="space-y-3 rounded-xl border border-dashed border-border p-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () =>
                  setBlockApprover(companyId, productId, {
                    identifier,
                    block,
                    step,
                    selfApprove,
                    accessDays: days,
                  }),
                () => {
                  setIdentifier("");
                  setDays("");
                  setSelfApprove(false);
                },
              );
            }}
          >
            <h3 className="text-sm font-semibold">{t("assignTitle")}</h3>
            <label className="block text-sm font-semibold" htmlFor="appr-id">
              {t("identifierLabel")}
            </label>
            <input
              id="appr-id"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={t("identifierPlaceholder")}
              className="w-full rounded-lg border border-border bg-background p-2 text-sm"
            />
            <p className="text-sm font-semibold">{t("blockLabel")}</p>
            <div className="flex flex-wrap gap-2">
              {PRODUCT_BLOCKS.map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={block === b}
                  className={`${ADMIN_TILE_CHOICE} ${block === b ? "border-accent" : ""}`}
                  onClick={() => setBlock(b)}
                >
                  {block === b ? "✓ " : ""}
                  {tb(b)}
                </button>
              ))}
            </div>
            <p className="text-sm font-semibold">{t("stepLabel")}</p>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: MAX_STEPS }, (_, i) => i + 1).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={step === s}
                  className={`${ADMIN_TILE_CHOICE} ${step === s ? "border-accent" : ""}`}
                  onClick={() => setStep(s)}
                >
                  {t("stepNo", { step: s })}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("stepHint")}</p>
            <label className="block text-sm font-semibold" htmlFor="appr-days">
              {t("daysLabel")}
            </label>
            <input
              id="appr-days"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              inputMode="numeric"
              placeholder={t("daysPlaceholder")}
              className="w-full rounded-lg border border-border bg-background p-2 text-sm"
            />
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={selfApprove}
                onChange={(e) => setSelfApprove(e.target.checked)}
                className="mt-1"
              />
              <span>{t("selfApproveLabel")}</span>
            </label>
            <p className="text-xs text-muted-foreground">{t("selfApproveHint")}</p>
            <button type="submit" disabled={pending} className={ADMIN_BUTTON}>
              {t("assignSubmit")}
            </button>
          </form>
        </section>
      ) : null}

      {closedChanges.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">{t("closedTitle")}</h2>
          {closedChanges.map((c) => (
            <article key={c.id} className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
              <p className="font-semibold">
                {tb(c.block)} · {t(`status.${c.status}`)}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("changeClosedMeta", { author: c.authorName, at: c.createdAt })}
              </p>
              {c.comment ? <p className="text-xs text-muted-foreground">{c.comment}</p> : null}
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}
