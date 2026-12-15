"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { updateNotifySettings } from "@/app/actions/notifications";
import { ADMIN_BUTTON_SECONDARY, saveButtonClass } from "@/lib/admin-ui";
import { DAILY_LIMIT_MAX, DAILY_LIMIT_MIN } from "@/lib/notifications/rules";

/**
 * Ширина выпадающего списка закреплена: он берёт её по самому длинному пункту, и
 * четыреста имён поясов распирали бы колонку на узком экране (находка GD).
 */
const FIELD = "w-full max-w-[320px] rounded-md border border-hairline bg-bg-tint px-3 py-2 text-[13px]";

export function NotifySettingsForm({
  zones,
  initial,
}: {
  locale: string;
  zones: string[];
  initial: { timezone: string; quietFrom: string; quietTo: string; dailyLimit: string };
}) {
  const t = useTranslations("notifications.settings");
  const tc = useTranslations("common");
  const router = useRouter();
  const [tz, setTz] = useState(initial.timezone);
  const [from, setFrom] = useState(initial.quietFrom);
  const [to, setTo] = useState(initial.quietTo);
  const [limit, setLimit] = useState(initial.dailyLimit);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Пояс браузера — подсказка одним нажатием, а не догадка за человека: ставим
  // его только по его же нажатию (разбор BN).
  //
  // Считается **после монтирования**, а не при отрисовке: сервер стоит в UTC, и
  // вычисленное при рендере значение разошлось бы с браузером — то же
  // расхождение гидратации, что поймал живой прогон BY у кнопки «слушать», и
  // та же причина, по которой FP спрашивает умения браузера снаружи рендера.
  const [guess, setGuess] = useState("");
  useEffect(() => {
    try {
      setGuess(Intl.DateTimeFormat().resolvedOptions().timeZone || "");
    } catch {
      setGuess("");
    }
  }, []);

  /** Тихо, пока менять нечего (правило GM). */
  const dirty =
    tz !== initial.timezone ||
    from !== initial.quietFrom ||
    to !== initial.quietTo ||
    limit !== initial.dailyLimit;

  function save() {
    if (!dirty) return;
    setMsg(null);
    setErr(null);
    startTransition(async () => {
      const res = await updateNotifySettings({
        timezone: tz,
        quietFrom: from,
        quietTo: to,
        dailyLimit: limit,
      });
      if (res.ok) {
        setMsg(t("saved"));
        router.refresh();
      } else {
        setErr(t(`error.${res.reason}`));
      }
    });
  }

  return (
    <div className="space-y-4 rounded-[16px] border border-hairline bg-card p-4">
      <div>
        <label className="mb-1 block text-[13px] font-semibold">{t("timezone")}</label>
        <select
          value={tz}
          onChange={(e) => setTz(e.target.value)}
          className={FIELD}
        >
          <option value="">{t("timezoneNone")}</option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        {guess && guess !== tz ? (
          <button
            type="button"
            onClick={() => setTz(guess)}
            className={`${ADMIN_BUTTON_SECONDARY} mt-2 sm:w-fit sm:px-6`}
          >
            {t("timezoneGuess", { zone: guess })}
          </button>
        ) : null}
        <p className="mt-1 text-[12px] text-muted">{t("timezoneHint")}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[13px] font-semibold">{t("quietFrom")}</label>
          <input
            type="time"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label className="mb-1 block text-[13px] font-semibold">{t("quietTo")}</label>
          <input
            type="time"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={FIELD}
          />
        </div>
      </div>
      <p className="text-[12px] text-muted">{t("quietHint")}</p>

      <div>
        <label className="mb-1 block text-[13px] font-semibold">{t("dailyLimit")}</label>
        <select
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          className={FIELD}
        >
          <option value="">{t("dailyLimitNone")}</option>
          {Array.from({ length: DAILY_LIMIT_MAX - DAILY_LIMIT_MIN + 1 }, (_, i) => DAILY_LIMIT_MIN + i).map(
            (n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ),
          )}
        </select>
        <p className="mt-1 text-[12px] text-muted">{t("dailyLimitHint")}</p>
      </div>

      <p className="text-[12px] text-muted">{t("urgentNote")}</p>

      <button
        type="button"
        onClick={save}
        disabled={pending || !dirty}
        className={`${saveButtonClass(dirty && !pending)} sm:w-fit sm:px-8`}
      >
        {dirty ? tc("saveChanges") : t("save")}
      </button>
      {dirty || msg ? null : (
        <p className="text-[13px] text-muted">
          <span className="text-up">✓</span> {tc("allSaved")}
        </p>
      )}
      {/* Отказ стоит у той кнопки, которую нажали (дефект CL/EI). */}
      {err ? <p className="text-[13px] font-semibold text-red-400">{err}</p> : null}
      {msg ? <p className="text-[13px] text-emerald-400">{msg}</p> : null}
    </div>
  );
}
