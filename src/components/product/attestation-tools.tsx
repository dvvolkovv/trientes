"use client";

/**
 * Подтверждения экспертов в кабинете стюарда (ТЗ WPP 5 «Подтверждения», 6 «Эксперт /
 * верификатор»), слайс FD: поиск эксперта, просьба подтвердить блок, состояния подписей.
 *
 * Самостоятельного подтверждения чужого паспорта нет, поэтому дверь одна и она здесь:
 * просьба стюарда означает согласие хозяина на то, что имя эксперта встанет в его
 * паспорт (разбор слайса).
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { PRODUCT_BLOCKS } from "@/lib/products/blocks";
import { cancelAttestationRequest, requestAttestation } from "@/app/actions/attestations";
import { findExperts } from "@/app/actions/attestation-search";
import { intlLocale } from "@/lib/locales";

export type AttestationRowView = {
  id: string;
  block: string;
  state: string;
  expertName: string;
  expertKind: string | null;
  expertScope: string | null;
  scope: string | null;
  docNumber: string | null;
  docUrl: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  note: string | null;
  declineReason: string | null;
  mine: boolean;
};

type ExpertHit = { id: string; name: string; kind: string | null; scope: string | null };

export function AttestationTools({
  companyId,
  productId,
  rows,
  locale,
}: {
  companyId: string;
  productId: string;
  rows: AttestationRowView[];
  locale: string;
}) {
  const t = useTranslations("cabinetProducts.attest");
  const tb = useTranslations("cabinetProducts.blocks");
  // Слова состояния и рода эксперта — одной копией, из области `attest` (слайс FD).
  const ta = useTranslations("attest");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ExpertHit[] | null>(null);
  const [expert, setExpert] = useState<ExpertHit | null>(null);
  const [block, setBlock] = useState<string>("documents");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const fmtDate = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium" }).format(new Date(iso)) : "—";

  function search() {
    setError(null);
    start(async () => {
      const res = await findExperts({ companyId, query });
      setHits(res.ok ? res.experts : []);
    });
  }

  function ask() {
    setError(null);
    setDone(null);
    if (!expert) {
      setError(t("errors.expert_required"));
      return;
    }
    start(async () => {
      const res = await requestAttestation({ companyId, productId, block, expertCompanyId: expert.id, note });
      if (res.ok) {
        setDone(t("asked"));
        router.refresh();
        setOpen(false);
        setExpert(null);
        setNote("");
        setQuery("");
        setHits(null);
      } else {
        setError(t(`errors.${res.reason}`));
      }
    });
  }

  function cancel(id: string) {
    setError(null);
    start(async () => {
      const res = await cancelAttestationRequest({ companyId, attestationId: id });
      if (res.ok) router.refresh();
      else setError(t(`errors.${res.reason}`));
    });
  }

  return (
    <section className="mt-10 border border-hairline rounded-lg p-4">
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("heading")}</h2>
      <p className="text-[13px] text-muted mb-3">{t("hint")}</p>

      {rows.length === 0 ? (
        <p className="text-[13px] text-muted mb-3">{t("empty")}</p>
      ) : (
        <ul className="space-y-2 mb-4">
          {rows.map((r) => (
            <li key={r.id} className="rounded-lg border border-hairline p-3">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-sm font-semibold">{r.expertName}</span>
                {r.expertKind ? (
                  <span className="text-[11px] uppercase tracking-[0.12em] text-muted">
                    {ta(`kind.${r.expertKind}`)}
                  </span>
                ) : null}
                <span
                  className={`text-[11px] rounded-full px-2 py-0.5 ${
                    r.state === "live"
                      ? "bg-[color-mix(in_oklab,var(--accent)_18%,transparent)] text-accent"
                      : "bg-hairline/40 text-muted"
                  }`}
                >
                  {ta(`state.${r.state}`)}
                </span>
              </div>
              <p className="text-[13px] text-muted">{t("onBlock", { block: tb(r.block) })}</p>
              {r.scope ? <p className="text-[13px]">{r.scope}</p> : null}
              {r.docNumber ? <p className="text-[13px] text-muted num">{t("docNumber", { value: r.docNumber })}</p> : null}
              {r.docUrl ? (
                <a href={r.docUrl} target="_blank" rel="nofollow noopener noreferrer" className="text-[13px] text-accent">
                  {t("docLink")}
                </a>
              ) : null}
              {r.issuedAt ? <p className="text-[12px] text-muted">{t("issuedAt", { date: fmtDate(r.issuedAt) })}</p> : null}
              {r.expiresAt ? <p className="text-[12px] text-muted">{t("expiresAt", { date: fmtDate(r.expiresAt) })}</p> : null}
              {r.state === "stale" ? <p className="text-[13px] text-muted">{t("staleHint")}</p> : null}
              {r.state === "declined" && r.declineReason ? (
                <p className="text-[13px] text-muted">{t("declinedReason", { reason: r.declineReason })}</p>
              ) : null}
              {r.state === "requested" ? (
                <button type="button" className={`${ADMIN_BUTTON_SECONDARY} mt-2`} disabled={pending} onClick={() => cancel(r.id)}>
                  {t("cancel")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {done ? <p className="text-[13px] text-accent mb-2">{done}</p> : null}

      {!open ? (
        <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen(true)}>
          {t("askOpen")}
        </button>
      ) : (
        <div className="rounded-lg border border-hairline p-3 space-y-3">
          <label className="block">
            <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">{t("searchLabel")}</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
              placeholder={t("searchPlaceholder")}
            />
          </label>
          <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={search}>
            {t("search")}
          </button>
          {hits !== null ? (
            hits.length === 0 ? (
              <p className="text-[13px] text-muted">{t("noExperts")}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {hits.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => setExpert(h)}
                    className={`${ADMIN_TILE_CHOICE} ${expert?.id === h.id ? "border-accent" : ""}`}
                  >
                    <span className="block text-sm font-semibold">{h.name}</span>
                    <span className="block text-[11px] text-muted">
                      {h.kind ? ta(`kind.${h.kind}`) : ""}
                      {h.scope ? ` · ${h.scope}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : null}

          <div>
            <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">{t("blockLabel")}</span>
            <div className="flex flex-wrap gap-2">
              {PRODUCT_BLOCKS.map((b) => (
                <button key={b} type="button" onClick={() => setBlock(b)} className={`${ADMIN_TILE_CHOICE} ${block === b ? "border-accent" : ""}`}>
                  {tb(b)}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="block text-[11px] uppercase tracking-[0.12em] text-muted mb-1">{t("noteLabel")}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-hairline bg-transparent px-3 py-2 text-base"
              placeholder={t("notePlaceholder")}
            />
          </label>

          {error ? <p className="text-[13px] text-red-500">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={ask}>
              {t("ask")}
            </button>
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen(false)}>
              {t("close")}
            </button>
          </div>
          <p className="text-[12px] text-muted">{t("chainNote")}</p>
        </div>
      )}
      {error && !open ? <p className="text-[13px] text-red-500 mt-2">{error}</p> : null}
    </section>
  );
}
