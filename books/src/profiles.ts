// Профили деятельности: конфигурация организации. Реестр в коде — у профиля
// есть смысл и модули, которые он включает; страна добавляет правила поверх.
export const PROFILES = {
  trade: { modules: ["sales", "purchases", "inventory", "cash"] },
  services: { modules: ["sales", "purchases", "cash"] },
  manufacturing: { modules: ["sales", "purchases", "inventory", "production"] },
  food: { modules: ["sales", "purchases", "inventory", "cash"] },
  nonprofit: { modules: ["donations", "purchases", "grants"] },
  finance: { modules: ["clientFunds", "custody", "exchange", "fees"] },
} as const;

export type ProfileKey = keyof typeof PROFILES;
export const PROFILE_KEYS = Object.keys(PROFILES) as ProfileKey[];

export function isProfile(v: string): v is ProfileKey {
  return (PROFILE_KEYS as string[]).includes(v);
}

/** Модули, включённые набором профилей; ядро (журнал, банк, крипта, налоги) есть всегда. */
export const CORE_MODULES = ["ledger", "bank", "crypto", "tax", "reports"] as const;

export function modulesFor(profiles: readonly string[]): string[] {
  const out = new Set<string>(CORE_MODULES);
  for (const p of profiles) if (isProfile(p)) for (const m of PROFILES[p].modules) out.add(m);
  return [...out];
}
