"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import {
  decideDossierAccess,
  revokeDossierAccess,
  unblockDossierCompany,
} from "@/app/actions/dossier";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_BUTTON_DANGER } from "@/lib/admin-ui";
import type { AccessScope, AccessStatus, DossierKind } from "@/lib/specialists/dossier";

/**
 * Запросы предприятий и уже открытые доступы (слайс DF, ТЗ: «специалист сам
 * решает, открыть доступ полностью, частично или отказать»).
 *
 * «Частично» требует выбора бумаг и отвергается вслух без него: нажавший
 * «открыть выбранные» и забывший выбрать должен узнать об этом, а не думать,
 * что открыл.
 */

export type RequestRow = {
  id: string;
  status: AccessStatus;
  scope: AccessScope;
  blocked: boolean;
  note: string | null;
  requestedAt: string;
  decidedAt: string | null;
  documentIds: string[];
  openDocs: number;
  company: { id: string; name: string; logoUrl: string | null };
  requestedBy: { username: string | null; name: string | null } | null;
};

export type PickDoc = { id: string; label: string; kind: DossierKind };

export function DossierRequests({
  locale,
  rows,
  docs,
}: {
  locale: string;
  rows: RequestRow[];
  docs: PickDoc[];
}) {
  const t = useTranslations("dossier");
  const format = useFormatter();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);

  function decide(accessId: string, decision: "ALL" | "SELECTED" | "DENY" | "BLOCK") {
    setErr(null);
    start(async () => {
      const res = await decideDossierAccess({
        accessId,
        decision,
        documentIds: decision === "SELECTED" ? picked : undefined,
      });
      if (res.ok) {
        setPicking(null);
        setPicked([]);
        router.refresh();
      } else setErr(t(`err.${res.reason}`));
    });
  }

  function revoke(accessId: string) {
    // Подтверждение — второе нажатие той же кнопки (приём BT).
    if (confirm !== accessId) {
      setConfirm(accessId);
      return;
    }
    setErr(null);
    start(async () => {
      const res = await revokeDossierAccess(accessId);
      setConfirm(null);
      if (res.ok) router.refresh();
      else setErr(t(`err.${res.reason}`));
    });
  }

  function unblock(accessId: string) {
    setErr(null);
    start(async () => {
      const res = await unblockDossierCompany(accessId);
      if (res.ok) router.refresh();
      else setErr(t(`err.${res.reason}`));
    });
  }

  if (rows.length === 0) return <p className="text-[13px] text-muted">{t("requests.none")}</p>;

  return (
    <div className="space-y-3">
      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}
      {rows.map((row) => (
        <div key={row.id} className="rounded-[16px] border border-hairline bg-card-alt p-3">
          <div className="flex items-center gap-2">
            {row.company.logoUrl ? (
              // Логотип предприятия бывает и чужого хоста — обычный <img>.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={row.company.logoUrl} alt="" className="h-8 w-8 rounded-[8px] object-cover" />
            ) : null}
            <Link
              href={`/${locale}/companies/${row.company.id}`}
              className="text-[14px] font-semibold underline [overflow-wrap:anywhere] hover:text-accent"
            >
              {row.company.name}
            </Link>
          </div>
          <div className="mt-1 text-[12.5px] text-muted">
            {t(`access.status.${row.status}`)}
            {row.status === "GRANTED"
              ? ` · ${t(`access.scope.${row.scope}`)} · ${t("access.openDocs", { count: row.openDocs })}`
              : ""}
            {row.blocked ? ` · ${t("access.blocked")}` : ""}
          </div>
          {row.requestedBy && (
            <div className="mt-1 text-[12px] text-muted [overflow-wrap:anywhere]">
              {t("requests.asked", {
                who: row.requestedBy.name || `@${row.requestedBy.username ?? ""}`,
                date: format.dateTime(new Date(row.requestedAt), { dateStyle: "short" }),
              })}
            </div>
          )}
          {row.note && (
            <p className="mt-2 whitespace-pre-line rounded-[12px] border border-hairline bg-card px-3 py-2 text-[13px] [overflow-wrap:anywhere]">
              {row.note}
            </p>
          )}

          {/* Открытый доступ правится теми же кнопками: состав — дело хозяина
              досье, и ждать нового запроса незачем. Живой прогон поймал, что
              иначе он замирал навсегда — компания повторно спросить не может
              (`already_open`), а у человека была только кнопка отзыва. */}
          {(row.status === "REQUESTED" || row.status === "GRANTED") && (
            <div className="mt-3 space-y-2">
              {picking === row.id ? (
                <div className="space-y-2">
                  <div className="text-[12px] uppercase tracking-wider text-muted">{t("requests.pick")}</div>
                  <div className="flex flex-wrap gap-2">
                    {docs.map((d) => {
                      const on = picked.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() =>
                            setPicked((prev) => (on ? prev.filter((x) => x !== d.id) : [...prev, d.id]))
                          }
                          className={`min-h-[44px] rounded-[12px] border px-3 text-[13px] transition-colors ${
                            on ? "border-accent bg-accent/10 font-semibold" : "border-hairline bg-card"
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => decide(row.id, "SELECTED")}
                    disabled={pending}
                    className={ADMIN_BUTTON}
                  >
                    {t("requests.openPicked")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPicking(null);
                      setPicked([]);
                    }}
                    className={ADMIN_BUTTON_SECONDARY}
                  >
                    {t("cancel")}
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => decide(row.id, "ALL")}
                    disabled={pending}
                    className={ADMIN_BUTTON}
                  >
                    {row.status === "GRANTED" ? t("requests.widenAll") : t("requests.openAll")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPicking(row.id);
                      // При правке состава уже открытые бумаги отмечены: иначе
                      // «изменить» молча означало бы «открыть заново с нуля».
                      setPicked(row.scope === "SELECTED" ? [...row.documentIds] : docs.map((d) => d.id));
                    }}
                    className={ADMIN_BUTTON_SECONDARY}
                  >
                    {row.status === "GRANTED" ? t("requests.changePicked") : t("requests.openSelected")}
                  </button>
                  {row.status === "REQUESTED" && (
                  <button
                    type="button"
                    onClick={() => decide(row.id, "DENY")}
                    disabled={pending}
                    className={ADMIN_BUTTON_SECONDARY}
                  >
                    {t("requests.deny")}
                  </button>
                  )}
                  {row.status === "REQUESTED" && (
                  <button
                    type="button"
                    onClick={() => decide(row.id, "BLOCK")}
                    disabled={pending}
                    className={ADMIN_BUTTON_DANGER}
                  >
                    {t("requests.block")}
                  </button>
                  )}
                </>
              )}
            </div>
          )}

          {row.status === "GRANTED" && (
            <button
              type="button"
              onClick={() => revoke(row.id)}
              disabled={pending}
              className={`${ADMIN_BUTTON_DANGER} mt-3`}
            >
              {confirm === row.id ? t("access.revokeConfirm") : t("access.revoke")}
            </button>
          )}

          {row.blocked && (
            <button
              type="button"
              onClick={() => unblock(row.id)}
              disabled={pending}
              className={`${ADMIN_BUTTON_SECONDARY} mt-3`}
            >
              {t("access.unblock")}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
