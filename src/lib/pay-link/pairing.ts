/**
 * Сопряжение кошелька по QR (слайс ID) — чистые правила.
 *
 * Доказательство владения ссылкой тут **не меняется**: его по-прежнему даёт наш код в
 * названии ссылки (`code.ts`), который вписывают в кабинете магазина под подписью
 * кошелька. Новое — только путь: код уезжает в QR, а зовёт нас кошелёк, а не человек
 * руками. Поэтому здесь нет ни подписи, ни ключей: принадлежность магазина кошельку
 * знает служба, а не мы (правило CP «ключей у нас нет и не будет»).
 *
 * Разбор набранного кода идёт **парсером адресов**, а не поиском подстроки: строку
 * копируют со страницы целиком, и `https://trientes.org@evil.example/w/8F3K2M9Q` —
 * это чужой хост с логином `trientes.org`, а не наш адрес (дословно правило CP слайса).
 */
import { CODE_ALPHABET, CODE_LENGTH } from "@/lib/pay-link/code";
import { PAY_LINK_HOST } from "@/lib/pay-link/parse";

/**
 * Код живёт десять минут. Он короче получаса у кода в названии (`CODE_TTL_MS`) нарочно:
 * там человек идёт в чужой кабинет и ищет ссылку, здесь код висит на экране и ждёт одного
 * движения камерой. Чем короче он виден, тем меньше у чужого глаза времени.
 */
export const PAIRING_TTL_MS = 10 * 60 * 1000;

/** Путь сопряжения. Короткий нарочно: чем меньше знаков, тем крупнее модули QR. */
export const PAIR_PATH = "/w/";

export type PairingKind = "PERSONAL" | "COMPANY" | (string & {});

export type PairingRow = {
  code: string;
  kind: PairingKind;
  userId: string;
  companyId: string | null;
  expiresAt: Date;
  usedAt: Date | null;
};

/** Состояние кода. Четыре исхода, и путать их нельзя: человеку нужны разные слова. */
export type PairingState = "live" | "used" | "expired" | "unknown";

export function pairingState(row: PairingRow | null, now: Date): PairingState {
  if (!row) return "unknown";
  if (row.usedAt !== null) return "used";
  return row.expiresAt.getTime() > now.getTime() ? "live" : "expired";
}

/**
 * Что делать со **вторым** предложением по одному коду (условие С-9 координатора DEX,
 * 23.12.2026).
 *
 * Код виден на экране, значит виден и чужому глазу. Подсмотревший его кошелёк предложил бы
 * свою ссылку поверх ссылки владельца, и тому осталось бы заметить подмену по номеру `pl_…`
 * на экране подтверждения. Правило надёжнее глаза: **две разные ссылки по одному коду гасят
 * код**, и подтверждать становится нечего — владелец берёт новый.
 *
 * Повтор **той же** ссылки сгоранием не считается (условие С-7): связь рвётся, и кошелёк шлёт
 * заново; отказ на честном повторе ронял бы работающее сопряжение.
 *
 * Номер сравнивается как есть: регистр в нём значим — `pl_Ab…` и `pl_ab…` принадлежат разным
 * магазинам (правило `parsePayLinkInput`).
 */
export type ProposalVerdict = "store" | "same" | "conflict";

export function proposalVerdict(current: string | null, incoming: string): ProposalVerdict {
  if (current === null) return "store";
  return current === incoming ? "same" : "conflict";
}

/** Исход кода, погашенного столкновением двух предложений: его читает экран владельца. */
export const PAIRING_BURNED = "burned_conflict";

/** Куда подключать. Незнакомая цель — `null`, а не догадка (правило BE). */
export type PairingTarget = { kind: "personal" } | { kind: "company"; companyId: string };

export function pairingTargetOf(row: Pick<PairingRow, "kind" | "companyId">): PairingTarget | null {
  if (row.kind === "PERSONAL") return { kind: "personal" };
  if (row.kind === "COMPANY") {
    return row.companyId ? { kind: "company", companyId: row.companyId } : null;
  }
  return null;
}

const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/**
 * Непроверенный ввод в код. Принимается голый код или наш адрес целиком; регистр
 * поднимается, пробелы и дефисы снимаются — код диктуют и набирают руками.
 */
export function normalizePairCode(raw: string): string | null {
  const text = raw.trim();
  if (text === "") return null;

  const direct = text.replace(/[\s-]/g, "").toUpperCase();
  if (CODE_RE.test(direct)) return direct;

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.hostname !== PAY_LINK_HOST) return null;
  if (!url.pathname.startsWith(PAIR_PATH)) return null;
  const tail = url.pathname.slice(PAIR_PATH.length).replace(/[\s-]/g, "").toUpperCase();
  return CODE_RE.test(tail) ? tail : null;
}

/** Адрес, который несут QR и строка «скопировать». Хост постоянный, не из окружения. */
export function pairUrl(code: string): string {
  return `https://${PAY_LINK_HOST}${PAIR_PATH}${code}`;
}

/**
 * Все коды отказа сопряжения — в одном месте, потому что их читают три двери: приёмник
 * кошелька, страница доделывания руками и экран с QR. У каждого обязаны быть свои слова
 * (болезнь BF: путь ключа на экране), и это держит тест.
 */
export const PAIR_REASONS = [
  "unauth", "csrf", "stale_login", "too_many", "not_found", "suspended",
  "code_unknown", "code_used", "code_expired", "code_burned",
  "bad_link", "link_missing", "link_off", "link_later",
  "code_required", "same_link", "no_channel", "contact_frozen",
  "generic",
] as const;
export type PairReason = (typeof PAIR_REASONS)[number];
