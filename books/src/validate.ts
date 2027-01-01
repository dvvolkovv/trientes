import { z } from "zod";
import { isProfile } from "./profiles.js";
import { isFiat } from "./core/units.js";

// Страну сверяем по форме; валюту учёта — по списку платформы (Intl), он и есть ISO 4217.
export const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "country_invalid");
export const currency = z.string().trim().toUpperCase().refine(isFiat, "currency_invalid");
export const profiles = z
  .array(z.string())
  .max(6)
  .refine((a) => a.every(isProfile), "profile_invalid")
  .transform((a) => [...new Set(a)]);
const name = z.string().trim().min(1, "name_required").max(200, "name_too_long");

export const createTenantBody = z.object({
  externalId: z.string().trim().min(1).max(100),
  name,
  country: country.optional(),
  baseCurrency: currency.optional(),
  profiles: profiles.optional(),
  planKey: z.string().trim().max(40).optional(),
  locale: z.enum(["en", "ru"]).optional(),
});

export const settingsBody = z
  .object({
    name: name.optional(),
    country: country.nullable().optional(),
    baseCurrency: currency.nullable().optional(),
    profiles: profiles.optional(),
    locale: z.enum(["en", "ru"]).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "empty");

export const keyBody = z.object({ name: z.string().trim().min(1).max(80) });

export const planBody = z.object({
  key: z.string().trim().regex(/^[a-z0-9_-]{2,40}$/),
  name,
  limits: z.object({
    users: z.number().int().positive().nullable(),
    documentsPerMonth: z.number().int().positive().nullable(),
    countries: z.number().int().positive().nullable(),
    features: z.array(z.string().max(40)).max(50),
  }),
  active: z.boolean().optional(),
  /** Цена за период; пусто или ноль — бесплатный тариф. Две цифры после точки, не больше. */
  price: z.union([z.string(), z.number()]).nullable().optional()
    .transform((v) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim().replace(",", ".")))
    .refine((v) => v === null || (/^\d{1,12}(\.\d{1,2})?$/.test(v)), "price_invalid"),
  currency: currency.optional(),
  period: z.enum(["MONTH", "YEAR"]).optional(),
  trialDays: z.number().int().min(0, "trial_invalid").max(365, "trial_invalid").optional(),
});

export const trialBody = z.object({
  days: z.number().int().min(0, "trial_invalid").max(365, "trial_invalid"),
  reason: z.string().trim().min(3, "reason_required").max(500),
  by: z.string().trim().max(120).optional(),
});

export const issueBillingBody = z.object({ by: z.string().trim().max(120).optional() });
export const payBillingBody = z.object({
  ref: z.string().trim().min(2, "ref_required").max(200),
  by: z.string().trim().max(120).optional(),
});
export const voidBillingBody = z.object({
  reason: z.string().trim().min(3, "reason_required").max(500),
  by: z.string().trim().max(120).optional(),
});

export const reasonBody = z.object({ reason: z.string().trim().min(3, "reason_required").max(500) });

/** Первая причина отказа zod словом-кодом, а не текстом. */
export function zodCode(e: z.ZodError): string {
  const i = e.issues[0];
  if (i?.message && /^[a-z_]+$/.test(i.message)) return i.message;
  return `${i?.path.join(".") || "body"}_invalid`;
}

export const panelLinkBody = z.object({
  userRef: z.string().trim().min(1).max(100),
  userName: z.string().trim().min(1, "user_name_required").max(120),
  role: z.enum(["VIEW", "EDIT"]),
  /** Управляет доступом других в панели (у Trientes — владелец предприятия). */
  manager: z.boolean().optional(),
  /** Внешний налоговый консультант (слайс LB): видит в панели список своих клиентов. */
  advisor: z.boolean().optional(),
  locale: z.enum(["en", "ru"]).optional(),
});
