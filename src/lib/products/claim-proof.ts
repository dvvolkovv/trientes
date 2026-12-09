/**
 * Доказательства прав на бренд в заявке производителя (ТЗ 13А.3, слайс FC).
 * Спека `docs/superpowers/specs/2026-12-09-wpp-brand-rights-proof-design.md`.
 *
 * Собираем три вида, названные самим ТЗ: регистрация товарного знака,
 * подтверждённый домен бренда, документы компании. Документы в форму не
 * принимаем — они идут вложениями в нитку дела (§ 2.2 спеки): приватный корень
 * под них уже есть, и восьмого заводить незачем.
 */

import { normalizeRequisite } from "@/lib/company-requisites";
import { safeHttpUrl } from "@/lib/safe-url";
import { siteDomain, domainMatches, type DomainMatch } from "@/lib/claims/domain-subject";

/** Ведомство пишут словами («EUIPO», «USPTO», «Patentamt Österreich»). */
export const OFFICE_MIN = 2;
export const OFFICE_MAX = 60;
/** Слова заявителя: зачем паспорт должен достаться именно ему. */
export const EVIDENCE_MIN = 10;
export const EVIDENCE_MAX = 2000;

export type ClaimProofInput = {
  evidence?: unknown;
  trademarkNumber?: unknown;
  trademarkOffice?: unknown;
  trademarkUrl?: unknown;
  brandDomain?: unknown;
};

export type ClaimProof = {
  evidence: string;
  trademarkNumber: string | null;
  trademarkOffice: string | null;
  trademarkUrl: string | null;
  brandDomain: string | null;
};

export type ClaimProofReason =
  | "evidence_required"
  | "evidence_too_long"
  | "trademark_invalid"
  | "trademark_office_required"
  | "trademark_number_required"
  | "trademark_office_invalid"
  | "trademark_url_invalid"
  | "brand_domain_invalid";

export type ClaimProofResult =
  | { ok: true; value: ClaimProof }
  | { ok: false; reason: ClaimProofReason };

function text(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

/**
 * Разбор доказательств.
 *
 * Номер знака и ведомство — **вместе или никак**: номер без ведомства не
 * проверить даже человеку (`302024…` принадлежит одному реестру, `018…`
 * другому), а ведомство без номера не говорит ничего. Формата самого номера не
 * проверяем (дословно разбор BV о реквизитах): проверяем длину, отсутствие
 * ссылки и управляющих знаков — той же функцией, что реквизиты предприятия.
 */
export function parseClaimProof(input: ClaimProofInput): ClaimProofResult {
  const evidence = typeof input.evidence === "string" ? input.evidence.trim() : "";
  if (evidence.length < EVIDENCE_MIN) return { ok: false, reason: "evidence_required" };
  if (evidence.length > EVIDENCE_MAX) return { ok: false, reason: "evidence_too_long" };

  const number = normalizeRequisite(typeof input.trademarkNumber === "string" ? input.trademarkNumber : null);
  if (!number.ok) return { ok: false, reason: "trademark_invalid" };

  const office = text(input.trademarkOffice);
  if (office !== "" && (office.length < OFFICE_MIN || office.length > OFFICE_MAX)) {
    return { ok: false, reason: "trademark_office_invalid" };
  }
  if (number.value !== null && office === "") return { ok: false, reason: "trademark_office_required" };
  if (number.value === null && office !== "") return { ok: false, reason: "trademark_number_required" };

  const urlRaw = text(input.trademarkUrl);
  let url: string | null = null;
  if (urlRaw !== "") {
    // Парсером адресов и только https (правило CP): регулярка «начинается на
    // https://euipo.europa.eu» читает `https://euipo.europa.eu@evil.example/`
    // как реестр, а `URL` — как логин на чужом хосте.
    if (!safeHttpUrl(urlRaw) || urlRaw.length > 500 || !/^https:\/\//i.test(urlRaw)) {
      return { ok: false, reason: "trademark_url_invalid" };
    }
    url = urlRaw;
  }

  const domainRaw = text(input.brandDomain);
  let domain: string | null = null;
  if (domainRaw !== "") {
    domain = siteDomain(domainRaw);
    if (domain === null) return { ok: false, reason: "brand_domain_invalid" };
  }

  return {
    ok: true,
    value: {
      evidence,
      trademarkNumber: number.value,
      trademarkOffice: number.value === null ? null : office,
      trademarkUrl: url,
      brandDomain: domain,
    },
  };
}

/** Как домен заявки относится к сайту бренда в самом паспорте. */
export type BrandDomainCheck =
  | { kind: "no_claim_domain" }
  | { kind: "no_passport_domain"; claimed: string }
  | { kind: "mismatch"; claimed: string; passport: string }
  | { kind: "match"; claimed: string; passport: string; match: DomainMatch };

/**
 * Сверка двух заявлений, а не доказательство: домен в паспорте вписывает любое
 * залистованное предприятие (правило BB), домен в заявке — сам заявитель.
 * Модератор обязан видеть эту сверку, а не искать её глазами.
 */
export function checkBrandDomain(claimDomain: string | null, brandWebsite: string | null): BrandDomainCheck {
  const claimed = claimDomain === null ? null : siteDomain(claimDomain);
  if (claimed === null) return { kind: "no_claim_domain" };
  const passport = siteDomain(brandWebsite);
  if (passport === null) return { kind: "no_passport_domain", claimed };
  const match = domainMatches(claimed, passport);
  if (match === null) return { kind: "mismatch", claimed, passport };
  return { kind: "match", claimed, passport, match };
}
