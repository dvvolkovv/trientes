"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { archivePolicyTemplate } from "@/app/actions/policies";
import { PolicySummary } from "@/components/policies/summary";
import { PolicyTemplateForm, type PolicyFormRow } from "@/components/policies/template-form";
import { POLICY_PRESETS, PRESET_SETTINGS } from "@/lib/policies/presets";
import { readSettings, type PolicySettings } from "@/lib/policies/settings";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TILE, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";

export type PolicyListRow = {
  id: string;
  name: string;
  settings: unknown;
  version: number;
  isDefault: boolean;
  categories: string[];
  archived: boolean;
  passports: number;
};

/**
 * Шаблоны политик предприятия (слайс ES). Правит их только владелец — страница его и
 * не показывает никому другому, но правило живёт и в самом действии: экран без серверной
 * проверки не защита (дыра BA).
 */
export function PolicyManager({
  companyId,
  rows,
  openNew = false,
}: {
  companyId: string;
  rows: PolicyListRow[];
  /** `?new=1` — форма открыта сразу: ссылкой на неё делятся, и ею же её мерит e2e. */
  openNew?: boolean;
}) {
  const t = useTranslations("cabinetPolicies");
  const tc = useTranslations("products.category");
  const router = useRouter();
  const [editing, setEditing] = useState<PolicyFormRow | null>(
    openNew ? { id: null, name: "", settings: {}, isDefault: false, categories: [] } : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function archive(id: string, restore: boolean) {
    setError(null);
    start(async () => {
      const r = await archivePolicyTemplate({ companyId, id, restore });
      if (r.ok) {
        setConfirmArchive(null);
        router.refresh();
        return;
      }
      setError(r.reason);
    });
  }

  function blank(name: string, settings: PolicySettings): PolicyFormRow {
    return { id: null, name, settings, isDefault: false, categories: [] };
  }

  if (editing) {
    return (
      <div className="space-y-4">
        <h2 className="text-[16px] font-semibold">{editing.id ? t("editHeading") : t("newHeading")}</h2>
        <PolicyTemplateForm companyId={companyId} row={editing} onDone={() => setEditing(null)} />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h2 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("ownHeading")}</h2>
        {rows.length === 0 ? <p className="text-[13px] text-muted">{t("ownEmpty")}</p> : null}
        {rows.map((row) => {
          const settings = readSettings(row.settings);
          return (
            <div key={row.id} className={`${ADMIN_TILE} text-start`}>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-[15px] font-semibold">{row.name}</span>
                {row.isDefault ? (
                  <span className="rounded-full border border-hairline px-2 py-0.5 text-[11px]">{t("defaultMark")}</span>
                ) : null}
                {row.archived ? (
                  <span className="rounded-full border border-hairline px-2 py-0.5 text-[11px] text-muted">
                    {t("archivedMark")}
                  </span>
                ) : null}
                <span className="num text-[11px] text-muted">{t("versionMark", { version: row.version })}</span>
              </div>
              {row.categories.length ? (
                <p className="mt-1 text-[12px] text-muted">
                  {t("categoriesLine", { list: row.categories.map((c) => tc(c)).join(", ") })}
                </p>
              ) : null}
              <p className="num mt-1 text-[12px] text-muted">{t("passportsLine", { count: row.passports })}</p>
              {/* Архив снял умолчание предприятия и назначения категориям, и возврат их
                  не вернёт (приём BE: снос роли **понижает**). Сказать это надо словами,
                  иначе человек удивится на другом экране. */}
              {row.archived ? <p className="mt-1 text-[12px] text-muted">{t("archivedNote")}</p> : null}
              <div className="mt-2">
                <PolicySummary settings={settings} empty={t("summaryEmpty")} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {!row.archived ? (
                  <button
                    type="button"
                    className={ADMIN_BUTTON_SECONDARY}
                    onClick={() =>
                      setEditing({
                        id: row.id,
                        name: row.name,
                        settings,
                        isDefault: row.isDefault,
                        categories: row.categories,
                      })
                    }
                  >
                    {t("edit")}
                  </button>
                ) : null}
                {row.archived ? (
                  <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={() => archive(row.id, true)}>
                    {t("restore")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={ADMIN_BUTTON_SECONDARY}
                    disabled={pending}
                    onClick={() => (confirmArchive === row.id ? archive(row.id, false) : setConfirmArchive(row.id))}
                  >
                    {confirmArchive === row.id ? t("archiveConfirm") : t("archive")}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {error ? <p className="text-[13px] text-danger">{t(`error.${error}`, { name: "" })}</p> : null}
        <button type="button" className={ADMIN_BUTTON} onClick={() => setEditing(blank("", {}))}>
          {t("createOwn")}
        </button>
      </section>

      <section className="space-y-3">
        <h2 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("presetHeading")}</h2>
        <p className="text-[13px] text-muted">{t("presetHint")}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {POLICY_PRESETS.map((key) => (
            <button
              key={key}
              type="button"
              className={`${ADMIN_TILE_CHOICE} text-start`}
              onClick={() => setEditing(blank(t(`preset.${key}.name`), PRESET_SETTINGS[key]))}
            >
              <span className="text-[14px] font-semibold">{t(`preset.${key}.name`)}</span>
              <span className="mt-1 block text-[12px] text-muted">{t(`preset.${key}.hint`)}</span>
              <span className="mt-2 block text-[11px] text-accent">{t("presetUse")}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
