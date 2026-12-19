"use client";

import { useState, useTransition } from "react";
import { FilePicker } from "@/components/common/file-picker";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { deleteDossierDoc } from "@/app/actions/dossier";
import {
  DOSSIER_DOCS_MAX,
  DOSSIER_KINDS,
  expiryState,
  type DossierKind,
} from "@/lib/specialists/dossier";
import { dossierDocUrl } from "@/lib/specialists/dossier-files";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Свои бумаги досье (слайс DF).
 *
 * Вид заведения выбирается **плитками**, а не выпадающим списком (правило AN:
 * действие — кнопка под палец; так же сделаны рубрики бумаг предприятия в BV).
 *
 * Форма и файл уходят **одной дверью** (`/api/dossier-doc/save`): бумага без
 * доказательства не заводится вовсе, а файл без строки положить некуда — две
 * двери дали бы двух авторов одной строки (правило BI).
 */

export type OwnDoc = {
  id: string;
  kind: DossierKind;
  kindCustom: string | null;
  title: string | null;
  fileName: string | null;
  filename: string | null;
  linkUrl: string | null;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
};

const PILL = "min-h-[44px] rounded-[12px] border px-3 text-[13px] transition-colors";

export function DossierForm({ docs }: { docs: OwnDoc[] }) {
  const t = useTranslations("dossier");
  const format = useFormatter();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const [kind, setKind] = useState<DossierKind>("diploma");
  const [kindCustom, setKindCustom] = useState("");
  const [title, setTitle] = useState("");
  const [issuer, setIssuer] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const input = "w-full rounded-md border border-hairline bg-bg-tint px-3 py-2 text-[13px]";
  const label = "mb-1 block text-[11px] uppercase tracking-wider text-muted";
  const full = docs.length >= DOSSIER_DOCS_MAX;

  function reset() {
    setTitle("");
    setIssuer("");
    setIssuedOn("");
    setExpiresOn("");
    setLinkUrl("");
    setKindCustom("");
    setFile(null);
  }

  async function save() {
    setErr(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("kind", kind);
      if (kind === "other") fd.append("kindCustom", kindCustom);
      fd.append("title", title);
      fd.append("issuer", issuer);
      fd.append("issuedOn", issuedOn);
      fd.append("expiresOn", expiresOn);
      fd.append("linkUrl", linkUrl);
      if (file) fd.append("file", file);
      const res = await fetch("/api/dossier-doc/save", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setErr(t(`err.${data.error ?? "failed"}`));
        return;
      }
      reset();
      setOpen(false);
      router.refresh();
    } catch {
      setErr(t("err.failed"));
    } finally {
      setBusy(false);
    }
  }

  function remove(id: string) {
    // Подтверждение — второе нажатие той же кнопки (приём BT): на телефоне
    // диалог это ещё один экран ради одного слова.
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setErr(null);
    start(async () => {
      const res = await deleteDossierDoc(id);
      setConfirmId(null);
      if (res.ok) router.refresh();
      else setErr(t(`err.${res.reason}`));
    });
  }

  const now = new Date();
  const rubric = (d: OwnDoc) => (d.kind === "other" && d.kindCustom ? d.kindCustom : t(`kind.${d.kind}`));

  return (
    <div className="space-y-3">
      {docs.length === 0 ? (
        <p className="text-[13px] text-muted">{t("none")}</p>
      ) : (
        <ul className="space-y-2">
          {docs.map((d) => {
            const expiry = expiryState(d.expiresOn ? new Date(d.expiresOn) : null, now);
            return (
              <li key={d.id} className="rounded-[14px] border border-hairline bg-card-alt px-3 py-2.5">
                <div className="num text-[11px] uppercase tracking-wider text-muted">{rubric(d)}</div>
                <div className="text-[14px] font-semibold [overflow-wrap:anywhere]">
                  {d.title || rubric(d)}
                </div>
                {d.issuer && <div className="text-[12.5px] text-muted [overflow-wrap:anywhere]">{d.issuer}</div>}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
                  {/* Дата на языке страницы, а не ISO: срок приглашения уже
                      однажды печатался в чужом формате (находка живого прогона DD). */}
                  {d.issuedOn && (
                    <span className="num">
                      {format.dateTime(new Date(d.issuedOn), { dateStyle: "short" })}
                    </span>
                  )}
                  {/* Истёкший срок не скрываем, а подписываем: скрытая бумага
                      читалась бы как «её нет», а это факт, который наниматель
                      обязан видеть. */}
                  {expiry && (
                    <span className={expiry === "expired" ? "font-semibold text-down" : expiry === "soon" ? "font-semibold text-accent" : ""}>
                      {t(`expiry.${expiry}`, {
                        date: d.expiresOn
                          ? format.dateTime(new Date(d.expiresOn), { dateStyle: "short" })
                          : "",
                      })}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {d.fileName && (
                    <a
                      href={dossierDocUrl(d.id, d.fileName)}
                      target="_blank"
                      rel="noreferrer"
                      className={`${PILL} border-hairline bg-card leading-[42px] hover:border-accent/60`}
                    >
                      {t("openFile")}
                    </a>
                  )}
                  {d.linkUrl && (
                    <a
                      href={d.linkUrl}
                      target="_blank"
                      rel="noreferrer nofollow"
                      className={`${PILL} border-hairline bg-card leading-[42px] hover:border-accent/60`}
                    >
                      {t("checkLink")}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => remove(d.id)}
                    disabled={pending}
                    className={`${PILL} border-hairline bg-card hover:border-down/60 disabled:opacity-60`}
                  >
                    {confirmId === d.id ? t("confirmDelete") : t("delete")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}

      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={full}
          className={ADMIN_BUTTON_SECONDARY}
        >
          {t("add")}
        </button>
      ) : (
        <div className="space-y-3 rounded-[18px] border border-hairline bg-card-alt p-3">
          <div>
            <span className={label}>{t("field.kind")}</span>
            <div className="flex flex-wrap gap-2">
              {DOSSIER_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={`${PILL} ${kind === k ? "border-accent bg-accent/10 font-semibold" : "border-hairline bg-card"}`}
                >
                  {t(`kind.${k}`)}
                </button>
              ))}
            </div>
          </div>
          {kind === "other" && (
            <div>
              <label className={label} htmlFor="dossier-rubric">
                {t("field.rubric")}
              </label>
              <input
                id="dossier-rubric"
                className={input}
                value={kindCustom}
                onChange={(e) => setKindCustom(e.target.value)}
              />
            </div>
          )}
          <div>
            <label className={label} htmlFor="dossier-title">
              {t("field.title")}
            </label>
            <input id="dossier-title" className={input} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className={label} htmlFor="dossier-issuer">
              {t("field.issuer")}
            </label>
            <input id="dossier-issuer" className={input} value={issuer} onChange={(e) => setIssuer(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="dossier-issued">
                {t("field.issuedOn")}
              </label>
              <input
                id="dossier-issued"
                type="date"
                className={input}
                value={issuedOn}
                onChange={(e) => setIssuedOn(e.target.value)}
              />
            </div>
            <div>
              <label className={label} htmlFor="dossier-expires">
                {t("field.expiresOn")}
              </label>
              <input
                id="dossier-expires"
                type="date"
                className={input}
                value={expiresOn}
                onChange={(e) => setExpiresOn(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className={label} htmlFor="dossier-link">
              {t("field.linkUrl")}
            </label>
            <input
              id="dossier-link"
              className={input}
              placeholder="https://"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
            />
          </div>
          <div>
            <label className={label} htmlFor="dossier-file">
              {t("field.file")}
            </label>
            <FilePicker
              label={file ? file.name : t("field.file")}
              accept="application/pdf,image/png,image/jpeg,image/webp"
              onFiles={(files) => setFile(files[0] ?? null)}
            />
            <p className="mt-1 text-[12px] text-muted">{t("fileHint")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className={ADMIN_BUTTON}
            >
              {t("save")}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setErr(null);
              }}
              className={ADMIN_BUTTON_SECONDARY}
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      )}
      {full && <p className="text-[12px] text-muted">{t("full", { max: DOSSIER_DOCS_MAX })}</p>}
    </div>
  );
}
