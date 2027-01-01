import { z } from "zod";
import { CRYPTO_CODE } from "./units.js";
import { CHART_LOCALES } from "./chart.js";

const name = z.string().trim().min(1, "name_required").max(200, "name_too_long");
const code = z.string().trim().min(1, "code_required").max(40, "code_too_long").regex(/^[A-Za-z0-9._-]+$/, "code_invalid");
const short = (max: number) => z.string().trim().max(max).optional();
const unitCode = z.string().trim().toUpperCase().max(25);
const amount = z.union([z.string(), z.number()]);

export const localeBody = z.enum(CHART_LOCALES);

export const assetBody = z.object({
  code: z.string().trim().toUpperCase().regex(CRYPTO_CODE, "asset_code_invalid"),
  name,
  network: z.string().trim().min(1, "network_required").max(40),
  contract: z.string().trim().regex(/^[A-Za-z0-9:_.-]{1,128}$/, "contract_invalid").optional(),
  decimals: z.number().int().min(0, "decimals_invalid").max(18, "decimals_invalid"),
});

export const accountBody = z.object({
  code,
  name,
  type: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]).optional(),
  parent: code.optional(),
  postable: z.boolean().optional(),
  unit: unitCode.optional(),
});

export const patchBody = z
  .object({ name: name.optional(), archived: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.archived !== undefined, "empty");

export const dimPatchBody = z
  .object({ name: name.optional(), archived: z.boolean().optional(), parent: z.string().trim().max(40).nullable().optional() })
  .refine((v) => v.name !== undefined || v.archived !== undefined || v.parent !== undefined, "empty");

export const dimensionBody = z.object({
  kind: z.enum(["BRANCH", "POINT", "CASH_DESK", "WAREHOUSE", "PROJECT", "COST_CENTER"]),
  code,
  name,
  parent: z.string().trim().max(40).optional(),
});

export const moneyBody = z.object({
  kind: z.enum(["CASH", "BANK", "ACQUIRING", "CRYPTO_WALLET", "EXCHANGE"]),
  name,
  unit: unitCode,
  dimension: z.string().trim().max(40).optional(),
  iban: z.string().trim().toUpperCase().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, "iban_invalid").optional(),
  bankName: short(120),
  network: short(40),
  address: z.string().trim().regex(/^[A-Za-z0-9:_.-]{8,128}$/, "address_invalid").optional(),
  provider: short(80),
});

export const ratesBody = z.object({
  rates: z
    .array(z.object({
      date: z.string(),
      unit: unitCode,
      quote: unitCode.optional(),
      rate: amount,
      source: z.string().trim().min(1, "source_required").max(80),
    }))
    .min(1, "rates_required")
    .max(500, "too_many_rates"),
});

export const counterpartyBody = z.object({
  kind: z.enum(["CUSTOMER", "SUPPLIER", "BOTH", "EMPLOYEE", "OTHER"]),
  name,
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "country_invalid").optional(),
  taxId: short(40),
  regNo: short(40),
  email: z.string().trim().email("email_invalid").max(200).optional(),
  externalId: short(100),
});

export const itemBody = z.object({
  name,
  uom: z.string().trim().min(1).max(20).regex(/^[a-z_]+$/, "uom_invalid"),
  trientesId: short(20),
  gtin: short(20),
  tcc: short(20),
  gpc: short(10),
  unspsc: short(10),
  hs: short(10),
  originCountry: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "country_invalid").optional(),
  externalId: short(100),
});

export const lineBody = z.object({
  account: z.string().trim().max(40).optional(),
  /** Счёт по ключу плана (`sales`, `vat_output`): у платформы нет кодов организации. */
  accountKey: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, "account_key_invalid").optional(),
  moneyAccount: z.string().trim().max(40).optional(),
  side: z.enum(["D", "C"], { message: "side_invalid" }),
  amount,
  unit: unitCode.optional(),
  baseAmount: amount.optional(),
  rate: amount.optional(),
  qty: amount.optional(),
  item: z.string().trim().max(40).optional(),
  counterparty: z.string().trim().max(40).optional(),
  dimensions: z.array(z.string().trim().max(40)).max(6).optional(),
  memo: short(300),
  taxRate: amount.optional(),
  taxBase: amount.optional(),
  taxCode: z.string().trim().max(16).optional(),
});

export const entryBody = z.object({
  date: z.string(),
  memo: short(500),
  externalId: z.string().trim().min(1).max(120).optional(),
  docRef: z.object({
    kind: z.string().trim().max(40),
    id: z.string().trim().max(120),
    url: z.string().url().max(500).optional(),
  }).optional(),
  dimensions: z.array(z.string().trim().max(40)).max(6).optional(),
  lines: z.array(lineBody).max(200, "too_many_lines"),
});

export const reverseBody = z.object({
  date: z.string().optional(),
  memo: short(500),
  externalId: z.string().trim().min(1).max(120).optional(),
});
