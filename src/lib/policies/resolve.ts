/**
 * Наследование политик (ТЗ WPP 19: организация → категория → паспорт → предложение),
 * слайс ES — чистая функция, без Prisma.
 *
 * Оговорка, которой в ТЗ нет: политика паспорта участвует в цепочке **только если её
 * шаблон принадлежит тому же предприятию**, что заводит предложение. Чужой паспорт
 * принадлежит миру (правило BB), и чужая политика не вправе назначать мою цену. Там, где
 * обе стороны одна организация, цепочка получается ровно такой, как в ТЗ.
 *
 * Пределы, наоборот, **всегда** берутся из собственной цепочки продавца: предел — это
 * правило организации своим сотрудникам, и выдать чужой организации власть над нашими
 * ставками нельзя.
 */
import { presetSettings, type PolicyPreset } from "@/lib/policies/presets";
import { readSettings, type PolicySettings } from "@/lib/policies/settings";

export type PolicyRow = {
  id: string;
  companyId: string;
  name: string;
  version: number;
  settings: unknown;
  isDefault: boolean;
  categories: string[];
  archivedAt: Date | null;
};

export type PolicyPassport = {
  policyId: string | null;
  policyPreset: string | null;
  policyVersion: number | null;
  category: string | null;
};

export type PolicySource = "passport" | "category" | "company" | "preset" | "none";

export type ResolvedPolicy = {
  settings: PolicySettings;
  source: PolicySource;
  /** Своё имя шаблона — показывается как есть; у готового шаблона имя даёт перевод. */
  templateName: string | null;
  templateId: string | null;
  preset: PolicyPreset | null;
  version: number | null;
};

const EMPTY: ResolvedPolicy = {
  settings: {},
  source: "none",
  templateName: null,
  templateId: null,
  preset: null,
  version: null,
};

function fromRow(row: PolicyRow, source: PolicySource): ResolvedPolicy {
  return {
    settings: readSettings(row.settings),
    source,
    templateName: row.name,
    templateId: row.id,
    preset: null,
    version: row.version,
  };
}

function live(rows: readonly PolicyRow[]): PolicyRow[] {
  return rows.filter((r) => r.archivedAt === null);
}

/**
 * Какая политика заполняет **новый паспорт**: шаблон категории этого предприятия →
 * умолчание предприятия → ничего. Архивный шаблон умолчанием не служит: он не
 * предлагается, а значит и подставлять его нечего.
 */
export function policyForNewPassport(rows: readonly PolicyRow[], category: string | null): ResolvedPolicy {
  const open = live(rows);
  if (category) {
    const byCat = open.find((r) => r.categories.includes(category));
    if (byCat) return fromRow(byCat, "category");
  }
  const def = open.find((r) => r.isDefault);
  return def ? fromRow(def, "company") : EMPTY;
}

/**
 * Какая политика заполняет **новое предложение**. Политика паспорта сильнее категории,
 * но только своя: иначе чужой стюард назначал бы нам валюту и режим цены.
 */
export function policyForOffer(
  rows: readonly PolicyRow[],
  companyId: string,
  passport: PolicyPassport | null,
): ResolvedPolicy {
  if (passport) {
    const own = live(rows).find((r) => r.id === passport.policyId && r.companyId === companyId);
    if (own) return { ...fromRow(own, "passport"), version: passport.policyVersion ?? own.version };
    const preset = presetSettings(passport.policyPreset);
    // Готовый шаблон записан на самом паспорте, то есть его выбрал человек; но связи с
    // предприятием у ключа нет, поэтому он годится только своему паспорту.
    if (preset && passport.policyId === null) {
      return {
        settings: preset,
        source: "passport",
        templateName: null,
        templateId: null,
        preset: passport.policyPreset as PolicyPreset,
        version: passport.policyVersion ?? null,
      };
    }
  }
  return policyForNewPassport(rows, passport?.category ?? null);
}

/**
 * Политика, из которой берутся **пределы** продавца: своя цепочка, без политики паспорта.
 */
export function policyForLimits(rows: readonly PolicyRow[], category: string | null): ResolvedPolicy {
  return policyForNewPassport(rows, category);
}

/** Выбор человека в мастере: свой шаблон, готовый шаблон или «без политики». */
export function policyFromChoice(
  rows: readonly PolicyRow[],
  choice: { templateId?: string | null; preset?: string | null },
): ResolvedPolicy {
  if (choice.templateId) {
    const row = live(rows).find((r) => r.id === choice.templateId);
    if (row) return fromRow(row, "passport");
    return EMPTY;
  }
  const preset = presetSettings(choice.preset);
  if (preset) {
    return {
      settings: preset,
      source: "preset",
      templateName: null,
      templateId: null,
      preset: choice.preset as PolicyPreset,
      version: null,
    };
  }
  return EMPTY;
}
