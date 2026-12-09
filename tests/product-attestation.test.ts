import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  EXPERT_KINDS,
  attestationConflict,
  attestationHash,
  attestationState,
  isExpertCompany,
  isPublicState,
  parseExpertGrant,
  parseIssue,
} from "@/lib/products/attestation";
import { passportLevel } from "@/lib/products/level";
import { PRODUCT_BLOCKS } from "@/lib/products/blocks";

/**
 * Граница слайса FD: подтверждение эксперта и уровень L4 (ТЗ WPP 5, 6).
 */
const EXPERT = {
  expertKind: "LAB",
  kybStatus: "APPROVED",
  status: "APPROVED",
  suspendedAt: null,
  deletedAt: null,
};

describe("признак эксперта", () => {
  it("требует разом признак, KYB, листинг и отсутствие надзорного снятия", () => {
    expect(isExpertCompany(EXPERT)).toBe(true);
    expect(isExpertCompany({ ...EXPERT, expertKind: null })).toBe(false);
    expect(isExpertCompany({ ...EXPERT, kybStatus: "PENDING" })).toBe(false);
    expect(isExpertCompany({ ...EXPERT, status: "PENDING" })).toBe(false);
    expect(isExpertCompany({ ...EXPERT, suspendedAt: new Date() })).toBe(false);
    expect(isExpertCompany({ ...EXPERT, deletedAt: new Date() })).toBe(false);
    expect(isExpertCompany(null)).toBe(false);
  });

  it("выдуманный род не принимается", () => {
    expect(parseExpertGrant({ kind: "WIZARD" }).ok).toBe(false);
    expect(parseExpertGrant({ kind: "LAB" }).ok).toBe(true);
  });
});

describe("конфликт интересов", () => {
  const base = {
    expertCompanyId: "x",
    stewardCompanyId: "steward",
    ownerCompanyId: "steward",
    createdByCompanyId: "creator",
    hasOffer: false,
    isMember: false,
  };
  it("подпись самому себе подписью не является", () => {
    expect(attestationConflict({ ...base, expertCompanyId: "steward" })).toBe("self_steward");
    expect(attestationConflict({ ...base, expertCompanyId: "creator" })).toBe("self_steward");
    expect(attestationConflict({ ...base, hasOffer: true })).toBe("self_seller");
    expect(attestationConflict({ ...base, isMember: true })).toBe("self_member");
    expect(attestationConflict(base)).toBeNull();
  });
});

describe("хэш проверенного вида блока", () => {
  it("не зависит от порядка ключей снимка", () => {
    const a = attestationHash({ productId: "p", block: "general", snapshot: { name: "A", brand: "B" } });
    const b = attestationHash({ productId: "p", block: "general", snapshot: { brand: "B", name: "A" } });
    expect(a).toBe(b);
  });

  it("меняется от правки значения, блока и паспорта", () => {
    const base = attestationHash({ productId: "p", block: "general", snapshot: { name: "A" } });
    expect(attestationHash({ productId: "p", block: "general", snapshot: { name: "B" } })).not.toBe(base);
    expect(attestationHash({ productId: "p", block: "media", snapshot: { name: "A" } })).not.toBe(base);
    expect(attestationHash({ productId: "q", block: "general", snapshot: { name: "A" } })).not.toBe(base);
  });
});

describe("состояние подтверждения", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const issued = { status: "ISSUED", snapshotHash: "h1", expiresAt: null, revokedAt: null };

  it("живое — когда подписано, не отозвано, не истекло и блок не правили", () => {
    expect(attestationState(issued, "h1", now)).toBe("live");
  });

  it("правка блока делает его устаревшим", () => {
    expect(attestationState(issued, "h2", now)).toBe("stale");
  });

  it("истечение старше устаревания: бумаги больше нет", () => {
    const expired = { ...issued, expiresAt: new Date("2026-12-01T00:00:00Z") };
    expect(attestationState(expired, "h2", now)).toBe("expired");
  });

  it("отзыв старше всего", () => {
    expect(attestationState({ ...issued, revokedAt: now }, "h1", now)).toBe("revoked");
  });

  /**
   * Дыра, которую поймал живой прогон FD: спека обещала, что со снятием признака подписи
   * гаснут, а состояние о признаке не спрашивало — подпись предприятия, у которого
   * признак сняли, оставалась живой и держала L4.
   */
  it("снятый признак эксперта гасит подпись и старше срока и устаревания", () => {
    expect(attestationState(issued, "h1", now, false)).toBe("unverified");
    const expired = { ...issued, expiresAt: new Date("2026-12-01T00:00:00Z") };
    expect(attestationState(expired, "h2", now, false)).toBe("unverified");
    expect(isPublicState("unverified")).toBe(false);
  });

  it("ждущее и отклонённое читаются своими состояниями", () => {
    expect(attestationState({ status: "REQUESTED", snapshotHash: null, expiresAt: null, revokedAt: null }, "h1", now)).toBe("requested");
    expect(attestationState({ status: "DECLINED", snapshotHash: null, expiresAt: null, revokedAt: null }, "h1", now)).toBe("declined");
  });

  it("покупателю видно живое, истёкшее и устаревшее, но не отозванное и не ждущее", () => {
    expect(isPublicState("live")).toBe(true);
    expect(isPublicState("expired")).toBe(true);
    expect(isPublicState("stale")).toBe(true);
    expect(isPublicState("revoked")).toBe(false);
    expect(isPublicState("requested")).toBe(false);
    expect(isPublicState("declined")).toBe(false);
  });
});

describe("разбор подписи эксперта", () => {
  it("без номера и без ссылки не принимается", () => {
    expect(parseIssue({ scope: "состав" })).toMatchObject({ ok: false, reason: "doc_required" });
  });

  it("номера достаточно, ссылки достаточно", () => {
    expect(parseIssue({ docNumber: "2026/4471-TR" }).ok).toBe(true);
    expect(parseIssue({ docUrl: "https://lab.example/reports/1" }).ok).toBe(true);
  });

  it("только https и парсером адресов", () => {
    expect(parseIssue({ docUrl: "http://lab.example/1" })).toMatchObject({ ok: false, reason: "doc_url_invalid" });
    expect(parseIssue({ docUrl: "javascript:alert(1)" })).toMatchObject({ ok: false, reason: "doc_url_invalid" });
    // Логин на чужом хосте адресом лаборатории не является (правило CP).
    const sneaky = parseIssue({ docUrl: "https://lab.example@evil.example/1" });
    expect(sneaky.ok).toBe(true);
    if (sneaky.ok) expect(new URL(sneaky.value.docUrl!).hostname).toBe("evil.example");
  });

  it("ссылка в номере не принимается", () => {
    expect(parseIssue({ docNumber: "см. https://evil.example" })).toMatchObject({
      ok: false,
      reason: "doc_number_invalid",
    });
  });

  it("срок в прошлом отвергается вслух", () => {
    expect(parseIssue({ docNumber: "R-1", expiresAt: "2020-01-01" })).toMatchObject({ ok: false, reason: "expires_past" });
    expect(parseIssue({ docNumber: "R-1", expiresAt: "2030-01-01" }).ok).toBe(true);
  });
});

describe("уровень L4", () => {
  // Категория «прочее» требует по шаблону только модель и вес — ступени L2 и L3 здесь
  // проверяются правилом уровней, а не полнотой шаблона категории.
  const full = {
    kind: "GOODS",
    category: "other",
    name: "Чай",
    description: "x".repeat(200),
    photoCount: 1,
    documentCount: 1,
    usage: "хранить в сухом месте",
    hasOrigin: true,
    attributes: [
      { key: "model", value: "T-1" },
      { key: "weight", value: "250", unit: "g" },
    ],
    attestations: 0,
  };

  it("без живого подтверждения остаётся L3 и называет недостающее", () => {
    const r = passportLevel(full);
    expect(r.level).toBe(3);
    expect(r.byLevel[4]).toEqual(["attestation"]);
  });

  it("живое подтверждение даёт L4", () => {
    expect(passportLevel({ ...full, attestations: 1 }).level).toBe(4);
  });

  it("L4 не берётся, пока не взяты предыдущие ступени", () => {
    expect(passportLevel({ ...full, attestations: 1, usage: null }).level).toBe(2);
  });
});

describe("слова", () => {
  const states = ["requested", "declined", "revoked", "unverified", "expired", "stale", "live"];

  it("слова состояния живут одной копией в `attest`", () => {
    for (const s of states) expect((en.attest.state as Record<string, string>)[s]).toBeTruthy();
  });

  /**
   * Границы ради: три копии одного словаря это ровно болезнь BQ — прогон переводов дал
   * «Ожидает эксперта», «Ожидание эксперта» и «Эксперт отказал» на одно и то же
   * состояние, и покупатель, продавец и эксперт читали разные слова.
   */
  it("копий словаря состояний и родов рядом нет", () => {
    expect("state" in en.products.attest).toBe(false);
    expect("kind" in en.products.attest).toBe(false);
    expect("state" in en.cabinetProducts.attest).toBe(false);
    expect("kind" in en.cabinetProducts.attest).toBe(false);
  });

  it("лишних состояний в словаре нет", () => {
    expect(Object.keys(en.attest.state).sort()).toEqual([...states].sort());
  });

  it("у каждого рода эксперта есть слова и подсказка у владельца платформы", () => {
    for (const k of EXPERT_KINDS) {
      expect((en.attest.kind as Record<string, string>)[k]).toBeTruthy();
      expect((en.admin.company.expert.kind as Record<string, string>)[k]).toBeTruthy();
      expect((en.admin.company.expert.kindHint as Record<string, string>)[k]).toBeTruthy();
    }
  });

  it("у каждого блока есть подпись, и она одна на все экраны", () => {
    for (const b of PRODUCT_BLOCKS) {
      expect((en.cabinetProducts.blocks as Record<string, string>)[b]).toBeTruthy();
    }
    // Публичная карточка читает те же подписи, что история паспорта и список участников:
    // вторая копия пяти строк разошлась бы с первой (болезнь списка локалей, AU).
    expect("block" in en.products.attest).toBe(false);
  });

  it("у каждого кода отказа эксперта есть слова", () => {
    const codes = [
      "owner_only",
      "not_expert",
      "not_found",
      "not_pending",
      "not_issued",
      "block_invalid",
      "scope_too_long",
      "doc_required",
      "doc_number_invalid",
      "doc_url_invalid",
      "expires_invalid",
      "expires_past",
      "reason_required",
    ];
    for (const c of codes) expect((en.attest.errors as Record<string, string>)[c]).toBeTruthy();
  });

  it("у каждого кода отказа стюарда есть слова", () => {
    const codes = [
      "expert_required",
      "block_invalid",
      "not_found",
      "forbidden",
      "not_steward",
      "not_expert",
      "self_steward",
      "self_seller",
      "self_member",
      "already_issued",
      "already_requested",
      "note_too_long",
      "too_many",
      "daily_limit",
      "not_pending",
    ];
    for (const c of codes) expect((en.cabinetProducts.attest.errors as Record<string, string>)[c]).toBeTruthy();
  });
});
