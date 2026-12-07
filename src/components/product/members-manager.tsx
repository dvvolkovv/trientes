"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  inviteProductMember,
  revokeProductInvite,
  revokeProductMember,
  setMemberBlocks,
} from "@/app/actions/product-members";
import { PRODUCT_BLOCKS } from "@/lib/products/blocks";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";

export type MemberCard = {
  id: string;
  companyName: string;
  blocks: string[];
  expiresAt: string | null;
  live: boolean;
  revokeReason: string | null;
};

export type InviteCard = {
  id: string;
  username: string | null;
  blocks: string[];
  expiresAt: string;
};

/**
 * Участники паспорта глазами стюарда (слайс ED, ТЗ WPP 6 и 6.1).
 *
 * Участник — предприятие: приглашение адресовано человеку по имени входа (так в ТЗ), а
 * входит он от имени своей организации. Блоки выбираются плитками 48 px — правило вида из
 * `admin-ui.ts` (AN), второго языка оформления слайс не изобретает.
 */
export function MembersManager({
  companyId,
  productId,
  members,
  invites,
}: {
  companyId: string;
  productId: string;
  members: MemberCard[];
  invites: InviteCard[];
}) {
  const t = useTranslations("cabinetProducts.members");
  const tb = useTranslations("cabinetProducts.blocks");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editBlocks, setEditBlocks] = useState<string[]>([]);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  function toggle(list: string[], key: string, set: (v: string[]) => void) {
    set(list.includes(key) ? list.filter((b) => b !== key) : [...list, key]);
  }

  function saveBlocks(memberId: string) {
    setError(null);
    startTransition(async () => {
      const r = await setMemberBlocks({ companyId, productId, memberId, blocks: editBlocks });
      if (r.ok) {
        setEditing(null);
        router.refresh();
      } else setError(r.reason);
    });
  }

  function revoke(memberId: string) {
    setError(null);
    startTransition(async () => {
      const r = await revokeProductMember({ companyId, productId, memberId, reason });
      if (r.ok) {
        setRevoking(null);
        setReason("");
        router.refresh();
      } else setError(r.reason);
    });
  }

  function dropInvite(inviteId: string) {
    setError(null);
    startTransition(async () => {
      const r = await revokeProductInvite({ companyId, productId, inviteId });
      if (r.ok) router.refresh();
      else setError(r.reason);
    });
  }

  return (
    <div className="space-y-4">
      <p className="text-[12.5px] text-muted">{t("intro")}</p>

      {members.length === 0 && invites.length === 0 ? (
        <p className="text-[12.5px] text-muted">{t("empty")}</p>
      ) : null}

      {members.map((m) => (
        <div key={m.id} className="rounded-[14px] border border-hairline p-3">
          <div className="text-[14px] font-semibold">{m.companyName}</div>
          <div className="mt-1 text-[12.5px] text-muted">
            {m.live
              ? t("blocksLine", { blocks: m.blocks.map((b) => tb(b)).join(" · ") })
              : t("revoked", { reason: m.revokeReason ?? "" })}
          </div>
          {m.live && m.expiresAt ? (
            <div className="text-[12.5px] text-muted">{t("until", { date: m.expiresAt })}</div>
          ) : null}

          {editing === m.id ? (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {PRODUCT_BLOCKS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => toggle(editBlocks, b, setEditBlocks)}
                    className={`${ADMIN_TILE_CHOICE} ${editBlocks.includes(b) ? "border-accent" : ""}`}
                    aria-pressed={editBlocks.includes(b)}
                  >
                    {editBlocks.includes(b) ? "✓ " : ""}
                    {tb(b)}
                  </button>
                ))}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <button type="button" disabled={pending} onClick={() => saveBlocks(m.id)} className={ADMIN_BUTTON}>
                  {t("saveBlocks")}
                </button>
                <button type="button" onClick={() => setEditing(null)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("cancel")}
                </button>
              </div>
            </div>
          ) : revoking === m.id ? (
            <div className="mt-3 space-y-2">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t("reasonPlaceholder")}
                className="w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[15px]"
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <button type="button" disabled={pending} onClick={() => revoke(m.id)} className={ADMIN_BUTTON_DANGER}>
                  {t("revokeConfirm")}
                </button>
                <button type="button" onClick={() => setRevoking(null)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("cancel")}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setEditing(m.id);
                  setEditBlocks(m.blocks);
                }}
                className={ADMIN_BUTTON_SECONDARY}
              >
                {m.live ? t("editBlocks") : t("restore")}
              </button>
              {m.live ? (
                <button type="button" onClick={() => setRevoking(m.id)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("revoke")}
                </button>
              ) : null}
            </div>
          )}
        </div>
      ))}

      {invites.map((i) => (
        <div key={i.id} className="rounded-[14px] border border-dashed border-hairline p-3">
          <div className="text-[14px] font-semibold">@{i.username ?? "—"}</div>
          <div className="mt-1 text-[12.5px] text-muted">
            {t("invitePending", { blocks: i.blocks.map((b) => tb(b)).join(" · "), date: i.expiresAt })}
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={() => dropInvite(i.id)}
            className={`${ADMIN_BUTTON_SECONDARY} mt-3`}
          >
            {t("dropInvite")}
          </button>
        </div>
      ))}

      <MemberInviteForm companyId={companyId} productId={productId} onDone={() => router.refresh()} />

      {error ? <p className="text-[12.5px] font-semibold text-red-500">{t(`errors.${error}`)}</p> : null}
    </div>
  );
}

/**
 * Форма приглашения — свой компонент: её рисует и раздел участников на странице паспорта,
 * и шаг «Участники» мастера (ТЗ 9, пункт 6). Вторая копия формы разошлась бы с первой
 * (урок BX о двух сборках одной витрины).
 */
export function MemberInviteForm({
  companyId,
  productId,
  onDone,
}: {
  companyId: string;
  productId: string;
  onDone: () => void;
}) {
  const t = useTranslations("cabinetProducts.members");
  const tb = useTranslations("cabinetProducts.blocks");
  const [pending, startTransition] = useTransition();
  const [identifier, setIdentifier] = useState("");
  const [blocks, setBlocks] = useState<string[]>(["description", "attributes", "media"]);
  const [days, setDays] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  function invite() {
    setError(null);
    startTransition(async () => {
      const r = await inviteProductMember({ companyId, productId, identifier, blocks, accessDays: days || null });
      if (r.ok) {
        setIdentifier("");
        setDays("");
        setSent(true);
        onDone();
      } else setError(r.reason);
    });
  }

  return (
    <div className="rounded-[14px] border border-hairline p-3">
      <div className="text-[13px] font-semibold">{t("inviteHeading")}</div>
      <p className="mt-1 text-[12.5px] text-muted">{t("inviteHint")}</p>
      <input
        value={identifier}
        onChange={(e) => setIdentifier(e.target.value)}
        placeholder={t("identifierPlaceholder")}
        className="mt-2 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[15px]"
      />
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {PRODUCT_BLOCKS.map((b) => (
          <button
            key={b}
            type="button"
            onClick={() => setBlocks(blocks.includes(b) ? blocks.filter((x) => x !== b) : [...blocks, b])}
            className={`${ADMIN_TILE_CHOICE} ${blocks.includes(b) ? "border-accent" : ""}`}
            aria-pressed={blocks.includes(b)}
          >
            {blocks.includes(b) ? "✓ " : ""}
            {tb(b)}
          </button>
        ))}
      </div>
      <label className="mt-2 block text-[12.5px] text-muted">
        {t("daysLabel")}
        <input
          value={days}
          onChange={(e) => setDays(e.target.value)}
          inputMode="numeric"
          placeholder={t("daysPlaceholder")}
          className="mt-1 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[15px]"
        />
      </label>
      <button
        type="button"
        disabled={pending || !identifier.trim()}
        onClick={invite}
        className={`${ADMIN_BUTTON} mt-3`}
      >
        {t("inviteAction")}
      </button>
      {sent && !error ? <p className="mt-2 text-[12.5px] text-muted">{t("inviteSent")}</p> : null}
      {error ? <p className="mt-2 text-[12.5px] font-semibold text-red-500">{t(`errors.${error}`)}</p> : null}
    </div>
  );
}
