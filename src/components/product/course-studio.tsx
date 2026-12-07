"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { deleteLesson, grantCourseAccess, moveLesson, revokeCourseAccess, saveLesson } from "@/app/actions/courses";
import { MAX_LESSONS, MAX_LESSON_BYTES } from "@/lib/courses/rules";
import { MediaRightsConsent } from "@/components/media/rights-consent";

/**
 * Уроки курса и выданные доступы глазами продавца (слайс EC).
 *
 * Порядок правится обменом соседей со **словами** на кнопках: голая стрелка ничего не
 * говорит (та же жалоба, что закрыл AN у действий очереди, и CE у кадров баннера).
 * Видео грузится потоком в свою дверь — `formData` на сотни мегабайт убил бы веб.
 */
export type StudioLesson = {
  id: string;
  position: number;
  title: string;
  note: string | null;
  durationMin: number | null;
  freePreview: boolean;
  hasVideo: boolean;
};

export type StudioGrant = {
  id: string;
  username: string | null;
  source: "SALE" | "MANUAL";
  state: "live" | "expired" | "revoked";
  expiresAt: string | null;
  deviceLimit: number | null;
  devices: number;
  saleNumber: number | null;
};

export function CourseStudio({
  companyId,
  productId,
  lessons,
  grants,
  accessDays,
  deviceLimit,
  linkConfigured,
}: {
  companyId: string;
  productId: string;
  lessons: readonly StudioLesson[];
  grants: readonly StudioGrant[];
  accessDays: number | null;
  deviceLimit: number | null;
  linkConfigured: boolean;
}) {
  const t = useTranslations("cabinetCourses.studio");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const [preview, setPreview] = useState(false);
  const [who, setWho] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  /**
   * Согласие на права (слайс EK). У курса оно особенно к месту: уроки — файлы продавца,
   * и продавать курс вправе только их владелец (правило EC).
   */
  const [rights, setRights] = useState(false);

  const field = "w-full rounded-md border border-hairline bg-card px-3 py-2 text-sm";
  const label = "mb-1 block text-[11px] uppercase tracking-wider text-muted";

  function reset() {
    setEditing(null);
    setTitle("");
    setNote("");
    setMinutes("");
    setPreview(false);
  }

  function run(key: string, fn: () => Promise<{ ok: boolean; reason?: string }>, okWord?: string) {
    setBusy(key);
    setError(null);
    setDone(null);
    start(async () => {
      const res = await fn();
      setBusy(null);
      if (!res.ok) setError(res.reason ?? "failed");
      else {
        setDone(okWord ?? t("saved"));
        // Список уроков и выданных доступов рисует сервер: без обновления продавец
        // нажимал кнопку и видел прежнюю строку (поймано живым прогоном).
        router.refresh();
      }
    });
  }

  async function upload(lessonId: string, file: File) {
    if (file.size > MAX_LESSON_BYTES) {
      setError("too_large");
      return;
    }
    setBusy(`up-${lessonId}`);
    setError(null);
    setDone(null);
    try {
      const res = await fetch(
        `/api/course-video/upload?companyId=${encodeURIComponent(companyId)}&lessonId=${encodeURIComponent(lessonId)}&rights=1`,
        { method: "POST", body: file, headers: { "content-type": "application/octet-stream" } },
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setError(data.error ?? "upload_failed");
      else {
        setDone(t("uploaded"));
        start(() => Promise.resolve());
        window.location.reload();
      }
    } catch {
      setError("upload_failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <p className="text-sm text-muted">{t("intro")}</p>
      <p className="mt-1 text-xs text-muted">{t("protection")}</p>
      {!linkConfigured ? <p className="mt-1 text-xs text-rose-400">{t("notConfigured")}</p> : null}

      <p className="mt-3 text-xs text-muted">
        {t("terms", { days: accessDays ?? 0, limit: deviceLimit ?? 0 })}
      </p>

      <ul className="mt-4 space-y-3">
        {lessons.map((l, i) => (
          <li key={l.id} className="rounded-lg border border-hairline p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {i + 1}. {l.title}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {l.durationMin ? t("minutes", { n: l.durationMin }) : t("noDuration")}
                  {l.freePreview ? ` · ${t("free")}` : ""}
                  {l.hasVideo ? "" : ` · ${t("noVideo")}`}
                </p>
              </div>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                className={ADMIN_BUTTON_SECONDARY}
                disabled={i === 0 || busy !== null}
                onClick={() => run(`mv-${l.id}`, () => moveLesson(companyId, productId, l.id, "up"))}
              >
                {t("up")}
              </button>
              <button
                type="button"
                className={ADMIN_BUTTON_SECONDARY}
                disabled={i === lessons.length - 1 || busy !== null}
                onClick={() => run(`mv-${l.id}`, () => moveLesson(companyId, productId, l.id, "down"))}
              >
                {t("down")}
              </button>
              <button
                type="button"
                className={ADMIN_BUTTON_SECONDARY}
                disabled={busy !== null || !rights}
                onClick={() => {
                  setUploadFor(l.id);
                  fileRef.current?.click();
                }}
              >
                {busy === `up-${l.id}` ? t("uploading") : l.hasVideo ? t("replaceVideo") : t("addVideo")}
              </button>
              <button
                type="button"
                className={ADMIN_BUTTON_SECONDARY}
                disabled={busy !== null}
                onClick={() => {
                  setEditing(l.id);
                  setTitle(l.title);
                  setNote(l.note ?? "");
                  setMinutes(l.durationMin ? String(l.durationMin) : "");
                  setPreview(l.freePreview);
                }}
              >
                {t("edit")}
              </button>
              <button
                type="button"
                className={`${ADMIN_BUTTON_SECONDARY} col-span-2`}
                disabled={busy !== null}
                onClick={() => run(`del-${l.id}`, () => deleteLesson(companyId, productId, l.id), t("deleted"))}
              >
                {t("remove")}
              </button>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-3">
        <MediaRightsConsent checked={rights} onChange={setRights} disabled={busy !== null} />
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="video/mp4"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const id = uploadFor;
          e.target.value = "";
          if (file && id) void upload(id, file);
        }}
      />

      <form
        className="mt-5 rounded-lg border border-hairline p-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            "save",
            async () => {
              const res = await saveLesson(companyId, productId, editing, {
                title,
                note,
                durationMin: minutes,
                freePreview: preview,
              });
              if (res.ok) reset();
              return res;
            },
            t("saved"),
          );
        }}
      >
        <p className="mb-2 text-sm font-semibold">{editing ? t("editTitle") : t("addTitle")}</p>
        <label className={label} htmlFor="lesson-title">
          {t("titleField")}
        </label>
        <input id="lesson-title" className={field} value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className={`${label} mt-2`} htmlFor="lesson-note">
          {t("noteField")}
        </label>
        <textarea id="lesson-note" className={field} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        <label className={`${label} mt-2`} htmlFor="lesson-min">
          {t("minutesField")}
        </label>
        <input
          id="lesson-min"
          className={field}
          inputMode="numeric"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />
          {t("freeField")}
        </label>
        <div className="mt-3 grid gap-2">
          <button type="submit" className={ADMIN_BUTTON} disabled={busy !== null || lessons.length >= MAX_LESSONS}>
            {busy === "save" ? t("saving") : editing ? t("saveEdit") : t("add")}
          </button>
          {editing ? (
            <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={reset}>
              {t("cancelEdit")}
            </button>
          ) : null}
        </div>
        {lessons.length >= MAX_LESSONS ? <p className="mt-2 text-xs text-muted">{t("tooMany")}</p> : null}
      </form>

      <div className="mt-6 rounded-lg border border-hairline p-3">
        <p className="mb-2 text-sm font-semibold">{t("accessTitle")}</p>
        <p className="text-xs text-muted">{t("accessIntro")}</p>
        <label className={`${label} mt-2`} htmlFor="grant-who">
          {t("whoField")}
        </label>
        <input id="grant-who" className={field} value={who} onChange={(e) => setWho(e.target.value)} />
        <button
          type="button"
          className={`${ADMIN_BUTTON} mt-2`}
          disabled={busy !== null}
          onClick={() =>
            run(
              "grant",
              async () => {
                const res = await grantCourseAccess(companyId, productId, who);
                if (res.ok) setWho("");
                return res;
              },
              t("granted"),
            )
          }
        >
          {busy === "grant" ? t("saving") : t("grant")}
        </button>

        <ul className="mt-4 space-y-2">
          {grants.length === 0 ? <li className="text-xs text-muted">{t("noGrants")}</li> : null}
          {grants.map((g) => (
            <li key={g.id} className="rounded-md border border-hairline p-2">
              <p className="text-sm">
                @{g.username ?? "—"} · {t(`state.${g.state}`)}
              </p>
              <p className="text-xs text-muted">
                {t(`source.${g.source}`)}
                {g.saleNumber ? ` · ${t("saleNo", { n: g.saleNumber })}` : ""}
                {` · ${t("devicesUsed", { n: g.devices, limit: g.deviceLimit ?? 0 })}`}
              </p>
              {g.state === "live" ? (
                revoking === g.id ? (
                  <div className="mt-2">
                    <input
                      className={field}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t("reasonField")}
                    />
                    <button
                      type="button"
                      className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
                      disabled={busy !== null}
                      onClick={() =>
                        run(
                          `rev-${g.id}`,
                          async () => {
                            const res = await revokeCourseAccess(companyId, g.id, reason);
                            if (res.ok) {
                              setRevoking(null);
                              setReason("");
                            }
                            return res;
                          },
                          t("revoked"),
                        )
                      }
                    >
                      {t("confirmRevoke")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
                    onClick={() => setRevoking(g.id)}
                  >
                    {t("revoke")}
                  </button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      </div>

      {error ? <p className="mt-3 text-sm text-rose-400">{t(`error.${error}`)}</p> : null}
      {done ? <p className="mt-3 text-sm text-emerald-400">{done}</p> : null}
    </div>
  );
}
