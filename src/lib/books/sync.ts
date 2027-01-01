/**
 * Перенос журнала проводок сайта в Trientes Books и сверка (слайс KF).
 *
 * Месяц параллельной работы: журнал сайта (HJ) остаётся источником, сервис получает те же
 * документы проводками по ключу `hj:<документ>`, и каждый прогон сверяет сальдо счетов за
 * прошлый и текущий месяц. Расхождение — это находка, а не ошибка прогона: она говорит,
 * что одна из двух записей не равна другой, и её надо разобрать до того, как сайт
 * перестанет считать журнал сам.
 *
 * Кого переносим: предприятия, подключившие Trientes Books (слайс KG), с включённой
 * бухгалтерией и названной валютой учёта. Без валюты учёта журнал итогов не считает (HJ),
 * и переносить нечего.
 *
 * Повтор безопасен: сервис узнаёт документ по ключу и отвечает `created: false`. Документ,
 * чьё тело с прошлого раза изменилось, сервис не перезаписывает (`external_id_conflict`):
 * проводка неизменяема, а такое изменение и есть то, что сверка обязана показать.
 */
import { prisma } from "@/lib/prisma";
import { accountingEnabled } from "@/lib/accounting/gate";
import { readJournal } from "@/lib/accounting/read";
import type { JournalDoc, AccountTotal } from "@/lib/accounting/journal";
import type { LedgerAccount } from "@/lib/accounting/accounts";
import { booksCall, booksConfigured } from "@/lib/books/client";
import {
  booksProfiles, requisitesOf, coinsOf, COIN_DECIMALS, mapDoc, needsBank, pointDimCode, reconcile, type MapSkip, type ReconcileDiff,
} from "@/lib/books/map";

export type CompanySyncResult = {
  companyId: string;
  tenantId: string | null;
  status: "ok" | "base_mismatch" | "failed";
  posted: number;
  existing: number;
  conflicts: string[];
  skipped: Partial<Record<MapSkip | "books_period_closed", number>>;
  failed: { doc: string; code: string }[];
  diffs: { month: string; diffs: ReconcileDiff[] }[];
  error?: string;
};

const BANK_NAME = "Trientes · деньги платформы";
const walletName = (coin: string) => `Trientes · ${coin}`;

function monthStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}
const ym = (d: Date) => d.toISOString().slice(0, 7);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Сальдо по счетам журнала из документов месяца — тем же правилом, что итоги HJ. */
export function journalTotals(docs: readonly JournalDoc[], currency: string): AccountTotal[] {
  const m = new Map<LedgerAccount, { debit: number; credit: number }>();
  for (const doc of docs) {
    if (doc.currency !== currency || !doc.postings.length) continue;
    for (const p of doc.postings) {
      const d = m.get(p.debit) ?? { debit: 0, credit: 0 };
      d.debit += p.amount; m.set(p.debit, d);
      const c = m.get(p.credit) ?? { debit: 0, credit: 0 };
      c.credit += p.amount; m.set(p.credit, c);
    }
  }
  return [...m.entries()].map(([account, s]) => ({ account, debit: s.debit, credit: s.credit }));
}

export type BooksCompany = {
  id: string;
  displayName: string;
  countryCode: string | null;
  accountingCurrency: string | null;
  activities: string[];
  moduleOverrides: unknown;
  kybStatus: string | null;
  /** Реквизиты карточки (BV): уходят в сервис, и там их правка организацией сильнее. */
  legalName?: string | null;
  registrationNumber?: string | null;
  taxNumber?: string | null;
  street?: string | null;
  houseNumber?: string | null;
  postalCode?: string | null;
  city?: string | null;
};

/** Одна выборка предприятия на перенос и на подключение. */
export const BOOKS_COMPANY_SELECT = {
  id: true, displayName: true, countryCode: true, accountingCurrency: true, activities: true,
  moduleOverrides: true, kybStatus: true,
  legalName: true, registrationNumber: true, taxNumber: true, street: true, houseNumber: true, postalCode: true, city: true,
} as const;

export async function ensureTenant(c: BooksCompany, locale: string): Promise<{ id: string; base: string | null; locale: string } | { error: string }> {
  const r = await booksCall("POST", "/v1/tenants", {
    body: {
      externalId: c.id,
      name: c.displayName.slice(0, 200),
      country: c.countryCode ?? undefined,
      baseCurrency: c.accountingCurrency ?? undefined,
      profiles: booksProfiles(c.activities),
      locale,
    },
  });
  const t = r.body.tenant as { id: string; base_currency: string | null; locale: string } | undefined;
  if (!t) return { error: String(r.body.code ?? `http_${r.status}`) };
  // Реквизиты — каждый раз: сервис сам решает, какие поля ещё наши (слайс KT), и повтор
  // без изменений ничего не пишет. Сбой реквизитов перенос не роняет.
  if (c.legalName !== undefined) {
    await booksCall("PUT", "/v1/me/requisites", { tenant: t.id, body: requisitesOf(c) }).catch(() => null);
  }
  // Язык организации закреплён в сервисе: описание проводки входит в её отпечаток, и
  // язык владельца, сменённый завтра, не должен делать вчерашние документы «другими».
  if (t.base_currency === c.accountingCurrency) return { id: t.id, base: t.base_currency, locale: t.locale };
  // Валюту учёта у предприятия поменяли — сервис примет её, только пока у него нет проводок.
  const p = await booksCall("PATCH", "/v1/me/settings", { tenant: t.id, body: { baseCurrency: c.accountingCurrency } });
  return { id: t.id, base: p.body.ok ? c.accountingCurrency : t.base_currency, locale: t.locale };
}

type Money = { id: string; kind: string; unit: string; name: string; archived: boolean };

async function ensureMoney(tenant: string, base: string, coins: Set<string>, bank: boolean) {
  const list = (await booksCall("GET", "/v1/money-accounts", { tenant })).body.money_accounts as Money[] | undefined ?? [];
  const live = list.filter((m) => !m.archived);
  let bankId = live.find((m) => m.kind === "BANK" && m.unit === base && m.name === BANK_NAME)?.id ?? null;
  if (bank && !bankId) {
    const r = await booksCall("POST", "/v1/money-accounts", { tenant, body: { kind: "BANK", name: BANK_NAME, unit: base } });
    bankId = (r.body.money_account as { id: string } | undefined)?.id ?? null;
  }
  const wallets = new Map<string, string>();
  if (coins.size) {
    const assets = new Set(((await booksCall("GET", "/v1/assets", { tenant })).body.assets as { code: string }[] | undefined ?? []).map((a) => a.code));
    for (const coin of coins) {
      if (!assets.has(coin)) {
        // Сеть монеты книга криптоучёта не называет — так и пишем, а не угадываем.
        await booksCall("POST", "/v1/assets", { tenant, body: { code: coin, name: coin, network: "unspecified", decimals: COIN_DECIMALS } });
      }
      let w = live.find((m) => m.kind === "CRYPTO_WALLET" && m.unit === coin && m.name === walletName(coin))?.id;
      if (!w) {
        const r = await booksCall("POST", "/v1/money-accounts", { tenant, body: { kind: "CRYPTO_WALLET", name: walletName(coin), unit: coin } });
        w = (r.body.money_account as { id: string } | undefined)?.id;
      }
      if (w) wallets.set(coin, w);
    }
  }
  return { bankId, walletOf: (c: string) => wallets.get(c) ?? null };
}

type Dim = { id: string; kind: string; code: string; archived: boolean };

/**
 * Точки продаж → аналитики «точка» сервиса (слайс KU). Код — номер точки Trientes, имя —
 * название точки при заведении; переименованную в сервисе точку не трогаем — своё
 * организации сильнее (приём KT). Архивированная организацией аналитика на строки не
 * кладётся: проводка тогда идёт без неё, а не отказом.
 */
async function ensurePoints(tenant: string, points: Map<string, string>) {
  const out = new Map<string, string>();
  if (points.size === 0) return out;
  const list = (await booksCall("GET", "/v1/dimensions?kind=POINT", { tenant })).body.dimensions as Dim[] | undefined ?? [];
  const byCode = new Map(list.map((d) => [d.code, d]));
  for (const [pointId, name] of points) {
    const code = pointDimCode(pointId);
    const had = byCode.get(code);
    if (had) { if (!had.archived) out.set(pointId, had.id); continue; }
    const r = await booksCall("POST", "/v1/dimensions", { tenant, body: { kind: "POINT", code, name: (name || code).slice(0, 120) } });
    const id = (r.body.dimension as { id: string } | undefined)?.id;
    if (id) out.set(pointId, id);
  }
  return out;
}

export async function syncCompanyToBooks(companyId: string, now = new Date()): Promise<CompanySyncResult | null> {
  const c = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      ...BOOKS_COMPANY_SELECT,
      members: { where: { role: "OWNER" }, take: 1, select: { user: { select: { preferredLocale: true } } } },
    },
  });
  if (!c || !c.accountingCurrency || !accountingEnabled(c)) return null;
  const res: CompanySyncResult = {
    companyId, tenantId: null, status: "ok", posted: 0, existing: 0, conflicts: [], skipped: {}, failed: [], diffs: [],
  };
  const locale = c.members[0]?.user.preferredLocale === "ru" ? "ru" : "en";
  const t = await ensureTenant(c, locale);
  if ("error" in t) return { ...res, status: "failed", error: t.error };
  res.tenantId = t.id;
  if (t.base !== c.accountingCurrency) return { ...res, status: "base_mismatch" };
  const base = c.accountingCurrency;

  const from = monthStart(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const journal = await readJournal(companyId, { from, to: now, accountingCurrency: base });
  const docs = [...journal.docs].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));

  const coins = new Set(docs.flatMap(coinsOf));
  const money = await ensureMoney(t.id, base, coins, docs.some(needsBank));
  const pointNames = new Map<string, string>();
  for (const d of docs) if (d.ref.pointId) pointNames.set(d.ref.pointId, d.party ?? "");
  const pointDims = await ensurePoints(t.id, pointNames);

  for (const doc of docs) {
    const body = mapDoc(doc, { baseCurrency: base, bankId: money.bankId, walletOf: money.walletOf, locale: t.locale, pointDimOf: (p) => pointDims.get(p) ?? null });
    if ("skip" in body) {
      if (body.skip !== "no_postings") res.skipped[body.skip] = (res.skipped[body.skip] ?? 0) + 1;
      continue;
    }
    const r = await booksCall("POST", "/v1/entries", { tenant: t.id, body });
    if (r.status === 201) res.posted++;
    else if (r.status === 200 && r.body.ok) res.existing++;
    else if (r.body.code === "external_id_conflict") res.conflicts.push(doc.id);
    else if (r.body.code === "period_closed") res.skipped.books_period_closed = (res.skipped.books_period_closed ?? 0) + 1;
    else res.failed.push({ doc: doc.id, code: String(r.body.code ?? `http_${r.status}`) });
  }

  // Сверка — только полные окна: прошлый месяц и текущий до сегодняшнего дня.
  for (const m0 of [from, monthStart(now)]) {
    const m1 = new Date(Date.UTC(m0.getUTCFullYear(), m0.getUTCMonth() + 1, 1));
    const monthDocs = docs.filter((d) => d.at >= m0 && d.at < m1);
    const last = new Date(Math.min(m1.getTime(), now.getTime()) - 1);
    // `source=hj` — только присланное отсюда: кассовые смены и ручные проводки организация
    // ведёт в Trientes Books сама, и в сверку журнала сайта они не идут (слайс KH).
    const tb = await booksCall("GET", `/v1/reports/trial-balance?from=${ymd(m0)}&to=${ymd(last)}&source=hj`, { tenant: t.id });
    const rows = (tb.body.accounts as { system_key: string | null; debit: string; credit: string }[] | undefined) ?? [];
    const diffs = reconcile(journalTotals(monthDocs, base), rows);
    if (diffs.length) res.diffs.push({ month: ym(m0), diffs });
  }
  if (res.failed.length) res.status = "failed";
  return res;
}

export type BooksSweepResult = {
  configured: boolean;
  companies: number;
  posted: number;
  existing: number;
  conflicts: number;
  failed: number;
  diffs: number;
  results: CompanySyncResult[];
};

export async function runBooksSync(now = new Date()): Promise<BooksSweepResult> {
  const out: BooksSweepResult = { configured: booksConfigured(), companies: 0, posted: 0, existing: 0, conflicts: 0, failed: 0, diffs: 0, results: [] };
  if (!out.configured) return out;
  const rows = await prisma.company.findMany({
    // Переносим только подключённые (слайс KG): сервис учёта — продукт, который предприятие
    // включает само, а не тень, которую мы заводим каждому, кто назвал валюту учёта.
    where: { booksTenantId: { not: null }, accountingCurrency: { not: null }, status: "APPROVED" },
    select: { id: true },
    take: 500,
  });
  for (const { id } of rows) {
    let r: CompanySyncResult | null;
    try {
      r = await syncCompanyToBooks(id, now);
    } catch (e) {
      r = {
        companyId: id, tenantId: null, status: "failed", posted: 0, existing: 0, conflicts: [], skipped: {}, failed: [], diffs: [],
        error: (e as Error).message.slice(0, 200),
      };
    }
    if (!r) continue;
    out.companies++;
    out.posted += r.posted; out.existing += r.existing; out.conflicts += r.conflicts.length;
    out.failed += r.failed.length + (r.error ? 1 : 0);
    out.diffs += r.diffs.reduce((n, m) => n + m.diffs.length, 0);
    out.results.push(r);
  }
  return out;
}
