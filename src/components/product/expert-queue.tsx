"use client";

/**
 * Очередь эксперта (слайс FD): подписать подтверждение, отказать с причиной, отозвать
 * своё. Правила те же, что на сервере (`attestationState`, `parseIssue`) — вторая копия
 * в браузере разошлась бы с первой (решение BF), поэтому состояние приходит готовым, а
 * не считается здесь.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_TILE } from "@/lib/admin-ui";
import { declineAttestation, issueAttestation, revokeAttestation } from "@/app/actions/attestations";
import { intlLocale } from "@/lib/locales";

export type ExpertRow = {
  id: string;
  state: string;
  block: string;
  blockLabel: string;
  productName: string;
  productSlug: string;
  brand: string | null;
  asker: string;
  note: string | null;
  scope: string | null;
  docNumber: string | null;
  docUrl: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  declineReason: string | null;
  revokeReason: string | null;
};

export function ExpertQueue({
  companyId,
  locale,
  rows,
}: {
  companyId: string;
  locale: string;
  rows: ExpertRow[];
}) {
  const t = useTranslations("attest");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<"issue" | "decline" | "revoke">("issue");
  const [scope, setScope] = useState("");
  const [docNumber, setDocNumber] = useState("");
  const [docUrl, setDocUrl] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const fmt = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium" }).format(new Date(iso)) : "—";

  function openForm(id: string, next: "issue" | "decline" | "revoke") {
    setOpenId(id);
    setMode(next);
    setError(null);
    setScope("");
    setDocNumber("");
    setDocUrl("");
    setExpiresAt("");
    setReason("");
  }

  function submit(id: string) {
    setError(null);
    start(async () => {
      const res =
        mode === "issue"
          ? await issueAttestation({ companyId, attestationId: id, scope, docNumber, docUrl, expiresAt })
          : mode === "decline"
            ? await declineAttestation({ companyId, attestationId: id, reason })
            : await revokeAttestation({ companyId, attestationId: id, reason });
      if (res.ok) {
        setOpenId(null);
        // Список рисует сервер: без обновления страница показывала прежнее состояние, а
        // в базе уже стоял отказ — тот же дефект, что живой прогон EC нашёл у отзыва
        // доступа к курсу.
        router.refresh();
      } else setError(t(`errors.${res.reason}`));
    });
  }

  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.id} className={`${ADMIN_TILE} text-start`}>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/${locale}/product/${r.productSlug}`} className="text-sm font-semibold hover:text-accent">
              {r.productName}
            </Link>
            {r.brand ? <span className="text-[12px] text-muted">{r.brand}</span> : null}
            <span
              className={`text-[11px] rounded-full px-2 py-0.5 ${
                r.state === "live"
                  ? "bg-[color-mix(in_oklab,var(--accent)_18%,transparent)] text-accent"
                  : "bg-hairline/40 text-muted"
              }`}
            >
              {t(`state.${r.state}`)}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-muted">{t("row.block", { block: r.blockLabel })}</p>
          <p className="text-[13px] text-muted">{t("row.asker", { name: r.asker })}</p>
          {r.note ? <p className="mt-1 text-[13px]">{t("row.note", { note: r.note })}</p> : null}
          {r.scope ? <p className="mt-1 text-[13px]">{r.scope}</p> : null}
          {r.docNumber ? <p className="text-[13px] text-muted num">{t("row.docNumber", { value: r.docNumber })}</p> : null}
          {r.docUrl ? (
            <a href={r.docUrl} target="_blank" rel="nofollow noopener noreferrer" className="text-[13px] text-accent">
              {t("row.docLink")}
            </a>
          ) : null}
          {r.issuedAt ? <p className="text-[12px] text-muted">{t("row.issuedAt", { date: fmt(r.issuedAt) })}</p> : null}
          {r.expiresAt ? <p className="text-[12px] text-muted">{t("row.expiresAt", { date: fmt(r.expiresAt) })}</p> : null}
          {r.state === "stale" ? <p className="mt-1 text-[13px] text-muted">{t("row.staleHint")}</p> : null}
          {r.state === "declined" && r.declineReason ? (
            <p className="mt-1 text-[13px] text-muted">{t("row.declined", { reason: r.declineReason })}</p>
          ) : null}
          {r.state === "revoked" && r.revokeReason ? (
            <p className="mt-1 text-[13px] text-muted">{t("row.revoked", { reason: r.revokeReason })}</p>
          ) : null}

          {openId === r.id ? (
            <div className="mt-3 space-y-3 rounded-lg border border-hairline p-3">
              {mode === "issue" ? (
                <>
                  <label className="block">
                    <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">{t("form.scope")}</span>
                    <textarea
                      value={scope}
                      onChange={(e) => setScope(e.target.value)}
                      rows={2}
                      className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
                      placeholder={t("form.scopePlaceholder")}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">{t("form.docNumber")}</span>
                    <input
                      value={docNumber}
                      onChange={(e) => setDocNumber(e.target.value)}
                      className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
                      placeholder={t("form.docNumberPlaceholder")}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">{t("form.docUrl")}</span>
                    <input
                      value={docUrl}
                      onChange={(e) => setDocUrl(e.target.value)}
                      className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
                      placeholder="https://"
                    />
                  </label>
                  <p className="text-[12px] text-muted">{t("form.docHint")}</p>
                  <label className="block">
                    <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">{t("form.expiresAt")}</span>
                    <input
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
                    />
                  </label>
                </>
              ) : (
                <label className="block">
                  <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">
                    {mode === "decline" ? t("form.declineReason") : t("form.revokeReason")}
                  </span>
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={2}
                    className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
                  />
                </label>
              )}
              {error ? <p className="text-[13px] text-red-500">{error}</p> : null}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={mode === "issue" ? ADMIN_BUTTON : ADMIN_BUTTON_DANGER}
                  disabled={pending}
                  onClick={() => submit(r.id)}
                >
                  {mode === "issue" ? t("form.confirmIssue") : mode === "decline" ? t("form.confirmDecline") : t("form.confirmRevoke")}
                </button>
                <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpenId(null)}>
                  {t("form.close")}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {r.state === "requested" ? (
                <>
                  <button type="button" className={ADMIN_BUTTON} onClick={() => openForm(r.id, "issue")}>
                    {t("actions.issue")}
                  </button>
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => openForm(r.id, "decline")}>
                    {t("actions.decline")}
                  </button>
                </>
              ) : null}
              {r.state === "live" || r.state === "stale" || r.state === "expired" ? (
                <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => openForm(r.id, "revoke")}>
                  {t("actions.revoke")}
                </button>
              ) : null}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
