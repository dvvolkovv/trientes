"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";
import { VoiceInput } from "@/components/voice/voice-input";
import { FilePicker } from "@/components/common/file-picker";
import { deleteLifeMark, disableLife, enableLife, setLifeHidden } from "@/app/actions/life";

function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; reason?: string }>, after?: () => void) =>
    start(async () => {
      setErr(null);
      const r = await fn();
      if (!r.ok) setErr(r.reason ?? "failed");
      else {
        after?.();
        router.refresh();
      }
    });
  return { pending, err, run };
}

export function LifeEnable() {
  const t = useTranslations("life");
  const { pending, err, run } = useAct();
  return (
    <div className="space-y-2">
      <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={() => run(enableLife)}>
        {t("intro.enable")}
      </button>
      {err ? <p className="text-sm text-down">{t(`error.${err}` as never)}</p> : null}
    </div>
  );
}

export function LifeDisable() {
  const t = useTranslations("life");
  const [armed, setArmed] = useState(false);
  const { pending, err, run } = useAct();
  return (
    <div className="space-y-2">
      <button
        type="button"
        className={ADMIN_BUTTON_DANGER}
        disabled={pending}
        onClick={() => (armed ? run(disableLife) : setArmed(true))}
      >
        {armed ? t("disable.confirm") : t("disable.button")}
      </button>
      {armed ? <p className="text-sm text-muted">{t("disable.hint")}</p> : null}
      {err ? <p className="text-sm text-down">{t(`error.${err}` as never)}</p> : null}
    </div>
  );
}

export function LifeMarkForm({ locale }: { locale: string }) {
  const t = useTranslations("life");
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  const [geoState, setGeoState] = useState<"idle" | "asking" | "denied" | "got">("idle");
  const [photo, setPhoto] = useState<File | null>(null);
  const { pending, err, run } = useAct();
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const locate = () => {
    if (!("geolocation" in navigator)) {
      setGeoState("denied");
      return;
    }
    setGeoState("asking");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const c = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setCoords(c);
        setGeoState("got");
        try {
          const res = await fetch(`/api/geo/country?lat=${c.lat}&lon=${c.lon}&lang=${encodeURIComponent(locale)}`);
          const data = (await res.json()) as { city?: string | null };
          if (data.city && !place) setPlace(data.city);
        } catch {
          /* без города — подпись человек наберёт сам */
        }
      },
      () => setGeoState("denied"),
      { enableHighAccuracy: false, timeout: 10000 },
    );
  };

  // Отметка с фото уходит одной дверью — маршрутом, а не серверным действием: файл и строка
  // пишутся вместе (правило BI).
  const save = () =>
    run(
      async () => {
        const body = new FormData();
        if (coords) {
          body.set("lat", String(coords.lat));
          body.set("lon", String(coords.lon));
        }
        body.set("placeLabel", place);
        body.set("note", note);
        if (photo) body.set("file", photo);
        const res = await fetch("/api/life-mark", { method: "POST", body });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        return data.ok ? { ok: true } : { ok: false, reason: data.error ?? "failed" };
      },
      () => {
        setCoords(null);
        setPlace("");
        setNote("");
        setPhoto(null);
        setGeoState("idle");
      },
    );

  return (
    <div className="space-y-3 rounded-[18px] border border-hairline bg-card p-4">
      <h2 className="text-base font-semibold">{t("mark.title")}</h2>
      <p className="text-sm text-muted">{t("mark.hint")}</p>
      <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={locate} disabled={geoState === "asking"}>
        <LineIcon name="locate" />
        {geoState === "got" ? t("mark.located") : t("mark.locate")}
      </button>
      {geoState === "denied" ? <p className="text-sm text-muted">{t("mark.denied")}</p> : null}
      <label className="block space-y-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t("mark.place")}</span>
        <input
          value={place}
          onChange={(e) => setPlace(e.target.value)}
          maxLength={120}
          className="h-11 w-full rounded-[12px] border border-hairline bg-bg px-3 text-sm"
        />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t("mark.note")}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          rows={3}
          className="w-full rounded-[12px] border border-hairline bg-bg px-3 py-2 text-sm"
        />
      </label>
      <VoiceInput value={note} onChange={setNote} />
      {preview ? (
        <div className="space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- предпросмотр своего файла до загрузки */}
          <img src={preview} alt="" className="max-h-60 w-full rounded-[12px] object-cover" />
          <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setPhoto(null)}>
            {t("mark.photoRemove")}
          </button>
        </div>
      ) : (
        <FilePicker label={t("mark.photo")} accept="image/png,image/jpeg,image/webp" onFiles={(f) => setPhoto(f[0] ?? null)} />
      )}
      <p className="text-xs text-muted">{t("mark.photoPrivate")}</p>
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending || (!coords && !note.trim() && !place.trim() && !photo)}
        onClick={save}
      >
        {t("mark.save")}
      </button>
      {!coords && !note.trim() && !place.trim() && !photo ? <p className="text-sm text-muted">{t("mark.needSomething")}</p> : null}
      {err ? <p className="text-sm text-down">{t(`error.${err}` as never)}</p> : null}
    </div>
  );
}

export function LifeEventAction({
  kind,
  refId,
  mode,
}: {
  kind: string;
  refId: string;
  mode: "hide" | "unhide" | "delete";
}) {
  const t = useTranslations("life");
  const [armed, setArmed] = useState(false);
  const { pending, err, run } = useAct();
  const onClick = () => {
    if (mode === "delete" && !armed) return setArmed(true);
    if (mode === "delete") return run(() => deleteLifeMark(refId));
    return run(() => setLifeHidden(kind, refId, mode === "hide"));
  };
  const label =
    mode === "hide" ? t("event.hide") : mode === "unhide" ? t("event.unhide") : armed ? t("event.deleteConfirm") : t("event.delete");
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={onClick}
        disabled={pending}
        className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}
      >
        {label}
      </button>
      {err ? <span className="text-xs text-down">{t(`error.${err}` as never)}</span> : null}
    </span>
  );
}
