"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  addDealer,
  decideSellerAccess,
  removeDealer,
  restoreSellerAccess,
  revokeSellerAccess,
  setSellerAccessMode,
} from "@/app/actions/seller-access";
import { SELLER_ACCESS_MODES } from "@/lib/products/seller-access";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";

export type AccessRequestCard = {
  id: string;
  companyName: string;
  countryCode: string | null;
  pointCount: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  price: number | null;
  currency: string | null;
  unit: string | null;
  cashbackPercent: number | null;
  note: string | null;
  conditions: string | null;
  decisionReason: string | null;
  revoked: boolean;
  revokeReason: string | null;
  hasOffer: boolean;
};

export type DealerCard = { id: string; companyName: string; note: string | null };

/**
 * Доступ продавцов к паспорту глазами хозяина (слайс EF, ТЗ WPP 9.2).
 *
 * Три плитки режима, список дилеров (он же правило автоодобрения «только авторизованные»)
 * и очередь заявок с тремя кнопками ТЗ: «Одобрить», «Одобрить с условиями», «Отклонить».
 * Вид — правилами `admin-ui.ts`; своего языка оформления слайс не изобретает.
 */
export function AccessManager({
  companyId,
  productId,
  mode,
  requests,
  dealers,
}: {
  companyId: string;
  productId: string;
  mode: string;
  requests: AccessRequestCard[];
  dealers: DealerCard[];
}) {
  const t = useTranslations("cabinetProducts.access");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [applyToNew, setApplyToNew] = useState(false);
  const [conditionsFor, setConditionsFor] = useState<string | null>(null);
  const [conditions, setConditions] = useState("");
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [revokeFor, setRevokeFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [dealerName, setDealerName] = useState("");
  const [added, setAdded] = useState<string | null>(null);

  function run(fn: () => Promise<{ ok: boolean; reason?: string } | undefined>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r?.ok) {
        after?.();
        router.refresh();
      } else setError(r?.reason ?? "forbidden");
    });
  }

  const pendingRows = requests.filter((r) => r.status === "PENDING" && !r.revoked);
  const decidedRows = requests.filter((r) => r.status !== "PENDING" || r.revoked);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="grid gap-2">
          {SELLER_ACCESS_MODES.map((m) => (
            <button
              key={m}
              type="button"
              disabled={pending}
              onClick={() => run(() => setSellerAccessMode({ companyId, productId, mode: m, applyToNew }))}
              className={`${ADMIN_TILE_CHOICE} ${mode === m ? "border-accent" : ""}`}
            >
              <span className="font-semibold">{t(`mode.${m}.label`)}</span>
              <span className="block text-[12.5px] text-muted leading-tight">{t(`mode.${m}.hint`)}</span>
            </button>
          ))}
        </div>
        <label className="flex items-start gap-2 text-[12.5px] text-muted">
          <input
            type="checkbox"
            checked={applyToNew}
            onChange={(e) => setApplyToNew(e.target.checked)}
            className="mt-[3px]"
          />
          <span>{t("applyToNew")}</span>
        </label>
        <p className="text-[12.5px] text-muted">{t("modeNote")}</p>
      </div>

      {mode === "AUTHORIZED" ? (
        <div className="space-y-2">
          <h3 className="text-[12.5px] font-semibold uppercase tracking-[0.15em] text-muted">{t("dealers.heading")}</h3>
          <p className="text-[12.5px] text-muted">{t("dealers.hint")}</p>
          {dealers.length === 0 ? <p className="text-[12.5px] text-muted">{t("dealers.empty")}</p> : null}
          {dealers.map((d) => (
            <div key={d.id} className="rounded-xl border border-border p-3 space-y-2">
              <p className="text-sm font-semibold">{d.companyName}</p>
              {d.note ? <p className="text-[12.5px] text-muted">{d.note}</p> : null}
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => removeDealer({ companyId, dealerId: d.id }))}
                className={ADMIN_BUTTON_SECONDARY}
              >
                {t("dealers.remove")}
              </button>
            </div>
          ))}
          <label className="block space-y-1">
            <span className="text-[12.5px] font-semibold">{t("dealers.addLabel")}</span>
            <input
              value={dealerName}
              onChange={(e) => setDealerName(e.target.value)}
              placeholder={t("dealers.placeholder")}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
          </label>
          <button
            type="button"
            disabled={pending || dealerName.trim().length < 2}
            onClick={() =>
              run(
                async () => {
                  const r = await addDealer({ companyId, identifier: dealerName });
                  if (r.ok) setAdded(r.name);
                  return r;
                },
                () => setDealerName(""),
              )
            }
            className={ADMIN_BUTTON}
          >
            {t("dealers.add")}
          </button>
          {added ? <p className="text-[12.5px] font-semibold text-emerald-500">{t("dealers.added", { name: added })}</p> : null}
        </div>
      ) : null}

      <div className="space-y-2">
        <h3 className="text-[12.5px] font-semibold uppercase tracking-[0.15em] text-muted">{t("queue.heading")}</h3>
        {pendingRows.length === 0 ? <p className="text-[12.5px] text-muted">{t("queue.empty")}</p> : null}
        {pendingRows.map((r) => (
          <div key={r.id} className="rounded-xl border border-border p-3 space-y-2">
            <p className="text-sm font-semibold">{r.companyName}</p>
            <p className="text-[12.5px] text-muted">
              {t("queue.who", { country: r.countryCode ?? "—", points: r.pointCount })}
            </p>
            {r.price !== null ? (
              <p className="text-[12.5px]">
                {t("queue.terms", {
                  price: r.price,
                  currency: r.currency ?? "",
                  unit: r.unit ?? "",
                  cashback: r.cashbackPercent ?? 0,
                })}
              </p>
            ) : null}
            {r.note ? <p className="text-[12.5px] text-muted">{r.note}</p> : null}
            <p className="text-[12.5px] text-muted">{t("queue.termsNote")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => decideSellerAccess({ companyId, productId, requestId: r.id, approve: true }))}
                className={ADMIN_BUTTON}
              >
                {t("queue.approve")}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setConditionsFor(conditionsFor === r.id ? null : r.id);
                  setConditions("");
                }}
                className={ADMIN_BUTTON_SECONDARY}
              >
                {t("queue.approveWithConditions")}
              </button>
            </div>
            {conditionsFor === r.id ? (
              <div className="space-y-2">
                <textarea
                  value={conditions}
                  onChange={(e) => setConditions(e.target.value)}
                  rows={3}
                  placeholder={t("queue.conditionsPlaceholder")}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  disabled={pending || conditions.trim().length < 3}
                  onClick={() =>
                    run(
                      () => decideSellerAccess({ companyId, productId, requestId: r.id, approve: true, conditions }),
                      () => setConditionsFor(null),
                    )
                  }
                  className={ADMIN_BUTTON}
                >
                  {t("queue.conditionsSave")}
                </button>
              </div>
            ) : null}
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setRejectFor(rejectFor === r.id ? null : r.id);
                setReason("");
              }}
              className={ADMIN_BUTTON_DANGER}
            >
              {t("queue.reject")}
            </button>
            {rejectFor === r.id ? (
              <div className="space-y-2">
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  placeholder={t("queue.reasonPlaceholder")}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => decideSellerAccess({ companyId, productId, requestId: r.id, approve: false, reason }),
                      () => setRejectFor(null),
                    )
                  }
                  className={ADMIN_BUTTON_DANGER}
                >
                  {t("queue.rejectConfirm")}
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {decidedRows.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-[12.5px] font-semibold uppercase tracking-[0.15em] text-muted">{t("granted.heading")}</h3>
          {decidedRows.map((r) => (
            <div key={r.id} className="rounded-xl border border-border p-3 space-y-2">
              <p className="text-sm font-semibold">{r.companyName}</p>
              <p className="text-[12.5px] text-muted">
                {r.revoked
                  ? t("granted.revoked", { reason: r.revokeReason ?? "" })
                  : r.status === "APPROVED"
                    ? r.conditions
                      ? t("granted.approvedWith", { conditions: r.conditions })
                      : t("granted.approved")
                    : t("granted.rejected", { reason: r.decisionReason ?? "" })}
              </p>
              {r.status === "APPROVED" && !r.revoked ? (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setRevokeFor(revokeFor === r.id ? null : r.id);
                      setReason("");
                    }}
                    className={ADMIN_BUTTON_DANGER}
                  >
                    {t("granted.revoke")}
                  </button>
                  {revokeFor === r.id ? (
                    <div className="space-y-2">
                      <p className="text-[12.5px] text-muted">{t("granted.revokeHint")}</p>
                      <textarea
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        rows={2}
                        placeholder={t("queue.reasonPlaceholder")}
                        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                      />
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() =>
                          run(
                            () => revokeSellerAccess({ companyId, productId, requestId: r.id, reason }),
                            () => setRevokeFor(null),
                          )
                        }
                        className={ADMIN_BUTTON_DANGER}
                      >
                        {t("granted.revokeConfirm")}
                      </button>
                    </div>
                  ) : null}
                </>
              ) : null}
              {r.revoked ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => restoreSellerAccess({ companyId, productId, requestId: r.id }))}
                  className={ADMIN_BUTTON_SECONDARY}
                >
                  {t("granted.restore")}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {error ? <p className="text-[12.5px] font-semibold text-red-500">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
