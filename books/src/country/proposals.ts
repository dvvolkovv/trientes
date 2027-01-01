import { createHash } from "node:crypto";
import type { CountryProposal, CountryProposalSupport, Prisma, PrismaClient } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { checkValue, paramDef, parseParam, parseSource, readPackValues, valueToText, type ParamValue } from "./params.js";
import { setPackValue, type RuleFail } from "./rules.js";

// Предложения консультантов в общий пакет страны (слайс LC).
//
// Консультант (человек, которого источник назвал консультантом — правило HO/LB) видит,
// что подсказка пакета устарела или неверна, и предлагает значение с источником. Похожие
// предложения (та же страна, тот же параметр, то же значение) сливаются в одно — второй
// консультант его подтверждает, а не плодит строку. Решает платформа: принять — значит
// записать подсказку пакета той же дверью, что правка владельца (`setPackValue`), и она
// снимает подпись консультанта пакета; отклонить — с причиной, её читает предложивший.
// Своё значение организации (KM) предложение не трогает: оно сильнее подсказки всегда.

export const PROPOSALS_PER_PERSON = 20;
const COUNTRY = /^[A-Z]{2}$/;

export type Who = { src: string; ref: string; name: string; tenantId: string | null };
export type ProposalRow = CountryProposal & { supports: CountryProposalSupport[] };

/** Отпечаток значения: одно значение — одна строка, как бы его ни набрали. */
export function valueHash(v: ParamValue): string {
  return createHash("sha256").update(canonical(v)).digest("hex").slice(0, 24);
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const same = (w: Who, src: string, ref: string) => w.src === src && w.ref === ref;

/** Кто уже стоит за предложением: автор и подтвердившие — по разным людям. */
export function backers(p: ProposalRow): number {
  return 1 + p.supports.length;
}

/**
 * Предложить значение. Совпало с живым предложением — это подтверждение, а не вторая
 * строка; совпало с нынешней подсказкой пакета — предлагать нечего.
 */
export async function propose(
  db: PrismaClient, actor: Actor, who: Who,
  b: { country: string; key: string; text: string; source: string; note?: string | null; noteLocale?: string },
): Promise<{ ok: true; id: string; merged: boolean } | RuleFail> {
  const country = b.country.trim().toUpperCase();
  if (!COUNTRY.test(country)) return { ok: false, status: 400, code: "country_invalid" };
  const def = paramDef(b.key);
  if (!def) return { ok: false, status: 404, code: "param_unknown" };
  const parsed = parseParam(def, b.text);
  if (!parsed.ok) return { ok: false, status: 400, code: parsed.code, line: parsed.line };
  // Источник обязателен: платформа принимает число, которое можно проверить, а не слово.
  const src = parseSource(b.source);
  if (!src.ok) return { ok: false, status: 400, code: "source_invalid" };
  if (!src.value) return { ok: false, status: 400, code: "source_required" };
  const note = (b.note ?? "").trim().slice(0, 500) || null;
  const noteLocale = /^[a-z]{2}$/.test(b.noteLocale ?? "") ? b.noteLocale! : "en";
  const pack = await db.countryPack.findUnique({ where: { country } });
  const hint = readPackValues(pack?.values)[def.key];
  const hash = valueHash(parsed.value);
  if (hint && valueHash(hint.value) === hash) return { ok: false, status: 409, code: "same_as_pack" };
  const openKey = `${country}:${def.key}:${hash}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const open = await db.countryProposal.findUnique({ where: { openKey }, include: { supports: true } });
    if (open) return support(db, actor, who, open, note);
    const mine = await db.countryProposal.count({ where: { proposedBySrc: who.src, proposedByRef: who.ref, status: "PENDING" } });
    if (mine >= PROPOSALS_PER_PERSON) return { ok: false, status: 429, code: "proposals_too_many" };
    try {
      const row = await db.$transaction(async (tx) => {
        const r = await tx.countryProposal.create({
          data: {
            country, key: def.key, value: parsed.value as Prisma.InputJsonValue, valueHash: hash, source: src.value, note, noteLocale,
            openKey, proposedBySrc: who.src, proposedByRef: who.ref, proposedByName: who.name.slice(0, 120), tenantId: who.tenantId,
          },
        });
        await audit(tx, actor, "COUNTRY_PROPOSAL_CREATED", who.tenantId, { id: r.id, country, key: def.key, name: who.name });
        return r;
      });
      return { ok: true, id: row.id, merged: false };
    } catch (e) {
      // Два консультанта предложили одно и то же разом: проигравший становится подтверждением.
      if ((e as { code?: string }).code !== "P2002") throw e;
    }
  }
  return { ok: false, status: 409, code: "conflict" };
}

async function support(db: PrismaClient, actor: Actor, who: Who, p: ProposalRow, note: string | null): Promise<{ ok: true; id: string; merged: boolean } | RuleFail> {
  if (p.status !== "PENDING") return { ok: false, status: 409, code: "not_pending" };
  if (same(who, p.proposedBySrc, p.proposedByRef) || p.supports.some((s) => same(who, s.userSrc, s.userRef))) {
    return { ok: false, status: 409, code: "already_backed" };
  }
  try {
    await db.$transaction(async (tx) => {
      await tx.countryProposalSupport.create({ data: { proposalId: p.id, userSrc: who.src, userRef: who.ref, userName: who.name.slice(0, 120), tenantId: who.tenantId, note } });
      await audit(tx, actor, "COUNTRY_PROPOSAL_SUPPORTED", who.tenantId, { id: p.id, country: p.country, key: p.key, name: who.name });
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return { ok: false, status: 409, code: "already_backed" };
    throw e;
  }
  return { ok: true, id: p.id, merged: true };
}

/** Подтвердить чужое предложение кнопкой — то же, что предложить то же значение. */
export async function supportProposal(db: PrismaClient, actor: Actor, who: Who, id: string): Promise<{ ok: true } | RuleFail> {
  const p = await db.countryProposal.findUnique({ where: { id }, include: { supports: true } });
  if (!p) return { ok: false, status: 404, code: "not_found" };
  const r = await support(db, actor, who, p, null);
  return r.ok ? { ok: true } : r;
}

/**
 * Отказаться от своего. Автор забирает предложение, только пока его никто не подтвердил:
 * иначе он забрал бы и чужое подтверждение. Подтвердивший снимает своё подтверждение.
 */
export async function withdrawOwn(db: PrismaClient, actor: Actor, who: Who, id: string): Promise<{ ok: true; withdrawn: boolean } | RuleFail> {
  const p = await db.countryProposal.findUnique({ where: { id }, include: { supports: true } });
  if (!p) return { ok: false, status: 404, code: "not_found" };
  if (p.status !== "PENDING") return { ok: false, status: 409, code: "not_pending" };
  const mySupport = p.supports.find((s) => same(who, s.userSrc, s.userRef));
  if (mySupport) {
    await db.countryProposalSupport.delete({ where: { id: mySupport.id } });
    await audit(db, actor, "COUNTRY_PROPOSAL_UNSUPPORTED", who.tenantId, { id, name: who.name });
    return { ok: true, withdrawn: false };
  }
  if (!same(who, p.proposedBySrc, p.proposedByRef)) return { ok: false, status: 404, code: "not_found" };
  if (p.supports.length) return { ok: false, status: 409, code: "has_supports" };
  const r = await db.countryProposal.updateMany({ where: { id, status: "PENDING" }, data: { status: "WITHDRAWN", openKey: null, decidedAt: new Date() } });
  if (!r.count) return { ok: false, status: 409, code: "not_pending" };
  await audit(db, actor, "COUNTRY_PROPOSAL_WITHDRAWN", who.tenantId, { id, name: who.name });
  return { ok: true, withdrawn: true };
}

/**
 * Решение платформы. Принять — записать подсказку пакета той же дверью, что правка
 * владельца; не вышло (у страны нет пакета и валюты) — предложение остаётся ждать.
 * Отклонить — только с причиной: её читает предложивший.
 */
export async function decideProposal(
  db: PrismaClient, actor: Actor, id: string,
  b: { accept: boolean; reason?: string | null; byName: string },
): Promise<{ ok: true } | RuleFail> {
  const p = await db.countryProposal.findUnique({ where: { id }, include: { supports: true } });
  if (!p) return { ok: false, status: 404, code: "not_found" };
  if (p.status !== "PENDING") return { ok: false, status: 409, code: "not_pending" };
  const reason = (b.reason ?? "").trim().slice(0, 500);
  if (!b.accept && reason.length < 3) return { ok: false, status: 400, code: "reason_required" };
  const claim = await db.countryProposal.updateMany({
    where: { id, status: "PENDING" },
    data: { status: b.accept ? "ACCEPTED" : "REJECTED", openKey: null, decidedAt: new Date(), decidedBy: b.byName.slice(0, 120), reason: reason || null },
  });
  if (!claim.count) return { ok: false, status: 409, code: "not_pending" };
  if (b.accept) {
    const def = paramDef(p.key)!;
    const v = checkValue(def, p.value);
    const applied = v.ok
      ? await setPackValue(db, actor, {
          country: p.country, key: p.key, text: valueToText(def, v.value), source: p.source ?? undefined,
          note: p.note ?? undefined, noteLocale: p.noteLocale, byName: `${b.byName} · ${p.proposedByName}`,
        })
      : ({ ok: false, status: 409, code: "value_invalid" } as RuleFail);
    if (!applied.ok) {
      await db.countryProposal.update({ where: { id }, data: { status: "PENDING", openKey: `${p.country}:${p.key}:${p.valueHash}`, decidedAt: null, decidedBy: null, reason: null } });
      return applied;
    }
  }
  await audit(db, actor, b.accept ? "COUNTRY_PROPOSAL_ACCEPTED" : "COUNTRY_PROPOSAL_REJECTED", null, {
    id, country: p.country, key: p.key, backers: backers(p), by: b.byName, ...(reason ? { reason } : {}),
  });
  return { ok: true };
}

export async function proposalsOf(db: PrismaClient, where: Prisma.CountryProposalWhereInput, take = 200): Promise<ProposalRow[]> {
  return db.countryProposal.findMany({ where, include: { supports: { orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "desc" }, take });
}

export function proposalJson(p: ProposalRow) {
  const def = paramDef(p.key);
  return {
    id: p.id, country: p.country, key: p.key, value: p.value, text: def ? valueToText(def, p.value as ParamValue) : "",
    source: p.source, note: p.note, note_locale: p.noteLocale, status: p.status,
    proposed_by: { src: p.proposedBySrc, name: p.proposedByName }, created_at: p.createdAt.toISOString(),
    supports: p.supports.map((s) => ({ src: s.userSrc, name: s.userName, note: s.note, at: s.createdAt.toISOString() })),
    backers: backers(p), decided_at: p.decidedAt?.toISOString() ?? null, decided_by: p.decidedBy, reason: p.reason,
  };
}
