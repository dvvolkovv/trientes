"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";
import { PASSKEY_NAME_MAX } from "@/lib/passkeys/rules";
import { finishAddPasskey, removePasskey, renamePasskey, startAddPasskey } from "@/app/actions/passkeys";

export type PasskeyRow = { id: string; name: string; added: string; used: string | null; synced: boolean };

const INPUT =
  "w-full min-w-0 rounded-lg border border-hairline bg-background px-3 py-2.5 text-sm focus:border-accent focus:outline-none";

/** Ключи входа в «Безопасности» (слайс LF): завести, переименовать, снять. */
export function PasskeyControls({ rows }: { rows: PasskeyRow[] }) {
  const t = useTranslations("cabinet.security.passkeys");
  const router = useRouter();
  const [supported, setSupported] = useState<boolean | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setSupported(browserSupportsWebAuthn());
  }, []);

  const say = (reason: string) => (t.has(`error.${reason}`) ? t(`error.${reason}`) : t("error.generic"));

  async function add() {
    setBusy(true);
    setMsg(null);
    try {
      const s = await startAddPasskey();
      if (!s.ok) return setMsg({ ok: false, text: say(s.reason) });
      let response: unknown;
      try {
        response = await startRegistration(s.options as Parameters<typeof startRegistration>[0]);
      } catch (e) {
        const n = (e as { name?: string }).name;
        return setMsg({ ok: false, text: n === "InvalidStateError" ? say("already_added") : say("cancelled") });
      }
      const f = await finishAddPasskey(response, name);
      if (!f.ok) return setMsg({ ok: false, text: say(f.reason) });
      setName("");
      setMsg({ ok: true, text: t("added") });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: say("generic") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 ? (
        <p className="text-sm">{t("none")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <PasskeyItem key={r.id} row={r} />
          ))}
        </ul>
      )}

      {supported === false ? (
        <p className="text-[13px] text-muted">{t("unsupported")}</p>
      ) : supported ? (
        <div className="flex flex-col gap-2">
          <label className="text-[13px] text-muted" htmlFor="passkey-name">
            {t("nameLabel")}
          </label>
          <input
            id="passkey-name"
            className={INPUT}
            value={name}
            maxLength={PASSKEY_NAME_MAX}
            placeholder={t("namePlaceholder")}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="button" disabled={busy} onClick={add} className={`${ADMIN_BUTTON} gap-2 sm:w-fit sm:px-8`}>
            <LineIcon name="fingerprint" />
            {t("add")}
          </button>
        </div>
      ) : null}
      {msg ? <p className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p> : null}
    </div>
  );
}

function PasskeyItem({ row }: { row: PasskeyRow }) {
  const t = useTranslations("cabinet.security.passkeys");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(row.name);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const say = (reason: string) => (t.has(`error.${reason}`) ? t(`error.${reason}`) : t("error.generic"));

  return (
    <li className="rounded-xl border border-hairline p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="break-words font-semibold">{row.name}</p>
        <p className="text-[12px] text-muted">
          {t("addedOn", { date: row.added })}
          {" · "}
          {row.used ? t("usedOn", { date: row.used }) : t("neverUsed")}
          {row.synced ? ` · ${t("synced")}` : ""}
        </p>
      </div>
      {editing ? (
        <div className="mt-3 flex flex-col gap-2">
          <input
            className={INPUT}
            value={name}
            maxLength={PASSKEY_NAME_MAX}
            aria-label={t("nameLabel")}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="button"
            disabled={pending}
            className={`${ADMIN_BUTTON} sm:w-fit sm:px-8`}
            onClick={() =>
              start(async () => {
                const r = await renamePasskey(row.id, name);
                if (!r.ok) return setError(say(r.reason));
                setEditing(false);
                router.refresh();
              })
            }
          >
            {t("save")}
          </button>
        </div>
      ) : null}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        {editing ? null : (
          <button type="button" className={`${ADMIN_BUTTON_SECONDARY} sm:w-fit sm:px-6`} onClick={() => setEditing(true)}>
            {t("rename")}
          </button>
        )}
        <button
          type="button"
          disabled={pending}
          className={`${ADMIN_BUTTON_DANGER} sm:w-fit sm:px-6`}
          onClick={() => {
            if (!sure) return setSure(true);
            start(async () => {
              const r = await removePasskey(row.id);
              if (!r.ok) {
                setSure(false);
                return setError(say(r.reason));
              }
              router.refresh();
            });
          }}
        >
          {sure ? t("removeSure") : t("remove")}
        </button>
      </div>
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
    </li>
  );
}
