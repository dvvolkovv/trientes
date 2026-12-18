/**
 * Режим работы предприятия (слайс GT, ТЗ шаг 2 мастера: «„Только реклама“ или „Реклама и
 * продажи с бухгалтерией“»).
 *
 * **Своей колонки под режим нет, и это решение.** Режим выражается уже существующими
 * переопределениями модулей (GS): «только реклама» — это предприятие, у которого не включён
 * ни один денежный модуль. Заведи мы поле — у факта стало бы два автора, и первая же правка
 * модуля руками развела бы их (правило BI).
 */
import { type ModuleKey, type ModuleOverrides } from "@/lib/modules/registry";

export const LAUNCH_MODES = ["ads", "sales"] as const;
export type LaunchMode = (typeof LAUNCH_MODES)[number];

/**
 * Модули, которые касаются денег и учёта. Любой из них включён — предприятие уже не «только
 * реклама»: касса пишет чек, отчёты считают выручку, криптоучёт ведёт книгу монет.
 */
export const MONEY_MODULES: readonly ModuleKey[] = ["payments", "till", "accounting", "cryptoAccounting"];

export function isLaunchMode(value: unknown): value is LaunchMode {
  return typeof value === "string" && (LAUNCH_MODES as readonly string[]).includes(value);
}

/** Режим как производная от включённого набора. */
export function companyMode(modules: readonly ModuleKey[]): LaunchMode {
  return MONEY_MODULES.some((m) => modules.includes(m)) ? "sales" : "ads";
}

/**
 * Переопределения для нового режима поверх нынешних.
 *
 * «Реклама» выключает все четыре поимённо. «Продажи» не ставят «вкл», а **снимают
 * переопределения**: сквозные модули включены по умолчанию (GS), и третье состояние
 * («как решает реестр») уже есть — двух путей к одному состоянию не заводим (правило BW).
 */
export function modeOverrides(mode: LaunchMode, current: ModuleOverrides = {}): ModuleOverrides {
  const next: ModuleOverrides = { ...current };
  for (const key of MONEY_MODULES) {
    if (mode === "ads") next[key] = false;
    else delete next[key];
  }
  return next;
}
