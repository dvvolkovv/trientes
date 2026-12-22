"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ADMIN_TILE_CHOICE,
  ADMIN_BUTTON_SECONDARY,
  adminChoiceLook,
  saveButtonClass,
} from "@/lib/admin-ui";
import {
  BUSINESS_ACTIVITIES,
  MODULE_KEYS,
  moduleBlocker,
  moduleDef,
  enabledModules,
  type BusinessActivity,
  type ModuleKey,
} from "@/lib/modules/registry";
import { companyMode, LAUNCH_MODES, type LaunchMode } from "@/lib/modules/mode";
import { setCompanyActivities, setCompanyModule, setCompanyMode } from "@/app/actions/company-modules";
import Link from "next/link";
import {
  CONSENT_MODULES,
  helpKeyForConsentModule,
  type ConsentModule,
} from "@/lib/help/registry";

/**
 * Выбор видов деятельности и ручное управление модулями (слайс GS).
 *
 * Набор модулей здесь считается **той же** чистой функцией, что на сервере
 * (`enabledModules`): вторая копия правила в браузере разошлась бы с первой (решение BF),
 * и человек видел бы на экране не то, что запишется.
 */
export function ModulesForm({
  locale,
  companyId,
  activities,
  overrides,
  unset,
  kybApproved,
  tilesPerModule,
}: {
  locale: string;
  companyId: string;
  activities: BusinessActivity[];
  overrides: ModuleKey[];
  unset: boolean;
  kybApproved: boolean;
  tilesPerModule: Record<string, number>;
}) {
  const router = useRouter();
  const t = useTranslations("business.modules");
  const tc = useTranslations("common");
  const [chosen, setChosen] = useState<BusinessActivity[]>(activities);
  const [modules, setModules] = useState<ModuleKey[]>(overrides);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const dirty = chosen.join(",") !== activities.join(",");
  const mode = companyMode(modules);

  function toggleActivity(key: BusinessActivity) {
    setSaved(false);
    setError(null);
    setChosen((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  function save() {
    start(async () => {
      const res = await setCompanyActivities(companyId, chosen);
      if (!res.ok) {
        setError(t(`error.${res.reason}`));
        return;
      }
      setError(null);
      setSaved(true);
      // Пересчитываем показ тем же правилом, что сервер: пустой выбор снова открывает всё.
      setModules(enabledModules(res.activities, {}));
    });
  }

  /**
   * Режим работы (слайс GT, шаг 2 мастера). Своей колонки у него нет — он производная от
   * включённых денежных модулей, и набор здесь пересчитывается **той же** функцией, что на
   * сервере: вторая копия правила показала бы человеку не то, что запишется (решение BF).
   */
  function switchMode(mode: LaunchMode) {
    setSaved(false);
    start(async () => {
      const res = await setCompanyMode(companyId, mode);
      if (!res.ok) {
        setError(t(`error.${res.reason}`));
        return;
      }
      setError(null);
      // Набор перечитываем с сервера, а не пересчитываем здесь: «продажи» снимают
      // переопределения, а прочие (выключенный руками модуль) остаются — браузер их не
      // знает, и вторая правда разошлась бы с первой (правило BI). Нажатие редкое, так
      // что обновление страницы тут дешевле второго источника истины (разбор GB).
      router.refresh();
    });
  }

  function switchModule(key: ModuleKey, value: boolean) {
    setSaved(false);
    start(async () => {
      const res = await setCompanyModule(companyId, key, value);
      if (!res.ok) {
        setError(t(`error.${res.reason}`));
        return;
      }
      setError(null);
      setModules((prev) => (value ? [...prev, key] : prev.filter((k) => k !== key)));
    });
  }

  return (
    <div className="space-y-8">
      {unset ? (
        <p className="rounded-xl border border-border bg-muted/40 p-4 text-sm">{t("unset")}</p>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("activitiesTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("activitiesHint")}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {BUSINESS_ACTIVITIES.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => toggleActivity(key)}
              className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, chosen.includes(key)).className}`}
            >
              {t(`activity.${key}`)}
            </button>
          ))}
        </div>
        <button type="button" onClick={save} disabled={!dirty || pending} className={saveButtonClass(dirty)}>
          {dirty ? tc("saveChanges") : saved ? t("saved") : tc("allSaved")}
        </button>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("mode.heading")}</h2>
        <p className="text-sm text-muted-foreground">{t("mode.hint")}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {LAUNCH_MODES.map((key) => (
            <button
              key={key}
              type="button"
              disabled={pending}
              onClick={() => switchMode(key)}
              className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, mode === key).className}`}
            >
              <span className="block text-[13px] font-semibold">{t(`mode.${key}`)}</span>
              <span className="mt-1 block text-[11.5px] font-normal leading-snug text-muted">
                {t(`mode.${key}Hint`)}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("modulesTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("modulesHint")}</p>
        <ul className="space-y-3">
          {MODULE_KEYS.filter((k) => moduleDef(k).by !== "always").map((key) => {
            const on = modules.includes(key);
            const blocker = on ? moduleBlocker(key, modules, { kybApproved }) : null;
            return (
              <li key={key} className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">{t(`module.${key}`)}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("tilesCount", { count: tilesPerModule[key] ?? 0 })}
                    </p>
                    {blocker === "kyb" ? (
                      <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t("blockedKyb")}</p>
                    ) : null}
                    {blocker?.startsWith("module:") ? (
                      <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                        {t("blockedModule", { module: t(`module.${blocker.slice(7)}` as never) })}
                      </p>
                    ) : null}
                  </div>
                  {!on && CONSENT_MODULES.includes(key as ConsentModule) ? (
                    // Модуль с согласием включается не отсюда, а со страницы справки:
                    // ТЗ требует «справка показывается сама перед включением». Выключение
                    // осталось здесь — согласие нужно на включение, а не на отказ.
                    <Link
                      href={`/${locale}/help/${helpKeyForConsentModule(key as ConsentModule)}?company=${companyId}`}
                      className={ADMIN_BUTTON_SECONDARY}
                    >
                      {t("readFirst")}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => switchModule(key, !on)}
                      className={`${ADMIN_BUTTON_SECONDARY} ${on ? "" : "opacity-70"}`}
                    >
                      {on ? t("on") : t("off")}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
