/**
 * Участники паспорта (слайс ED, ТЗ WPP 6 и 6.1) — чистые правила и границы.
 *
 * Главное, что здесь проверяется: поле паспорта не может оказаться вне всех блоков
 * (иначе участник правил бы его без всякого разрешения), и исход `member` не проходит
 * туда, где прежние проверки написаны как `=== "direct"`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLOCK_FIELDS,
  PRODUCT_BLOCKS,
  blockOfField,
  blocksOutside,
  fieldsWithoutBlock,
  parseBlocks,
} from "@/lib/products/blocks";
import {
  ACCESS_DAYS_MAX,
  accessDaysOf,
  accessExpiry,
  activeMembership,
  canInviteMembers,
  inviteExpiry,
  invitePending,
  revokeReasonOk,
} from "@/lib/products/members";
import { editKind, type EditorCompany, type ProductGate } from "@/lib/products/rules";
import { TRACKED_FIELDS } from "@/lib/products/validate";

const EN = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8")) as {
  cabinetProducts: { blocks: Record<string, string>; members: { errors: Record<string, string> } };
};

const COMPANY: EditorCompany = {
  id: "c1",
  status: "APPROVED",
  suspendedAt: null,
  deletedAt: null,
  permissions: { products: "EDIT" } as never,
};

const LIVE: ProductGate = {
  ownerCompanyId: "owner",
  createdByCompanyId: "owner",
  publishedAt: new Date("2026-01-01"),
  suspendedAt: null,
  mergedIntoId: null,
  deletedAt: null,
};

describe("блоки паспорта", () => {
  it("каждое отслеживаемое поле принадлежит ровно одному блоку", () => {
    expect(fieldsWithoutBlock()).toEqual([]);
    const seen = new Set<string>();
    for (const block of PRODUCT_BLOCKS) {
      for (const field of BLOCK_FIELDS[block]) {
        expect(seen.has(field), `${field} в двух блоках`).toBe(false);
        seen.add(field);
      }
    }
    expect(seen.size).toBe(TRACKED_FIELDS.length);
  });

  it("у каждого блока есть подпись", () => {
    for (const block of PRODUCT_BLOCKS) expect(EN.cabinetProducts.blocks[block], block).toBeTruthy();
  });

  it("набор блоков разбирается в порядке реестра и без повторов", () => {
    expect(parseBlocks(["media", "general", "media", "nope"])).toEqual(["general", "media"]);
    expect(parseBlocks("description")).toEqual(["description"]);
    expect(parseBlocks(null)).toEqual([]);
  });

  it("чужой блок называется, а не обрезается молча", () => {
    expect(blocksOutside(["description", "usage"], ["description"])).toEqual([]);
    expect(blocksOutside(["description", "photos"], ["description"])).toEqual(["media"]);
    // Поле вне реестра блоков правит только стюард: такого поля быть не должно, но
    // откат правки приходит и из истории — значит отказ, а не пропуск.
    expect(blocksOutside(["mystery"], ["description"])).toEqual([...PRODUCT_BLOCKS]);
  });

  it("поле знает свой блок", () => {
    expect(blockOfField("gtin")).toBe("general");
    expect(blockOfField("documents")).toBe("documents");
    expect(blockOfField("nope")).toBeNull();
  });
});

describe("живое участие", () => {
  const now = new Date("2026-12-07T12:00:00Z");

  it("отозванное и истёкшее не действует", () => {
    expect(activeMembership([{ companyId: "c1", blocks: ["media"], expiresAt: null, revokedAt: null }], "c1", now))
      .not.toBeNull();
    expect(
      activeMembership([{ companyId: "c1", blocks: ["media"], expiresAt: null, revokedAt: now }], "c1", now),
    ).toBeNull();
    // Истёкший срок гасит доступ сам, без прогона (приём AS).
    expect(
      activeMembership(
        [{ companyId: "c1", blocks: ["media"], expiresAt: new Date("2026-12-06"), revokedAt: null }],
        "c1",
        now,
      ),
    ).toBeNull();
    // Участие без блоков — это отказ другими словами.
    expect(activeMembership([{ companyId: "c1", blocks: [], expiresAt: null, revokedAt: null }], "c1", now)).toBeNull();
    expect(activeMembership([{ companyId: "c2", blocks: ["media"], expiresAt: null, revokedAt: null }], "c1", now))
      .toBeNull();
  });

  it("срок доступа — целое число суток или без ограничения", () => {
    expect(accessExpiry(now, null)).toEqual({ ok: true, at: null });
    expect(accessExpiry(now, "")).toEqual({ ok: true, at: null });
    expect(accessExpiry(now, 0)).toEqual({ ok: false });
    expect(accessExpiry(now, ACCESS_DAYS_MAX + 1)).toEqual({ ok: false });
    expect(accessExpiry(now, "2,5")).toEqual({ ok: false });
    const ok = accessExpiry(now, 30);
    expect(ok.ok && ok.at?.toISOString().slice(0, 10)).toBe("2027-01-06");
  });

  it("приглашение живёт две недели и гаснет ответом", () => {
    const expiresAt = inviteExpiry(now);
    expect(Math.round((expiresAt.getTime() - now.getTime()) / 86_400_000)).toBe(14);
    expect(invitePending({ acceptedAt: null, declinedAt: null, revokedAt: null, expiresAt }, now)).toBe(true);
    expect(invitePending({ acceptedAt: now, declinedAt: null, revokedAt: null, expiresAt }, now)).toBe(false);
    expect(invitePending({ acceptedAt: null, declinedAt: null, revokedAt: null, expiresAt: new Date("2026-12-01") }, now))
      .toBe(false);
  });

  it("причина отзыва обязательна", () => {
    expect(revokeReasonOk("ok")).toBe(false);
    expect(revokeReasonOk("договор кончился")).toBe(true);
  });
});

describe("кто приглашает", () => {
  it("хозяин паспорта — да, чужой — нет", () => {
    expect(canInviteMembers({ ownerCompanyId: "owner", createdByCompanyId: "x", publishedAt: new Date() }, "owner"))
      .toBe(true);
    expect(canInviteMembers({ ownerCompanyId: "owner", createdByCompanyId: "x", publishedAt: new Date() }, "x"))
      .toBe(false);
  });

  it("у черновика — завёдшее предприятие", () => {
    expect(canInviteMembers({ ownerCompanyId: null, createdByCompanyId: "c1", publishedAt: null }, "c1")).toBe(true);
    expect(canInviteMembers({ ownerCompanyId: null, createdByCompanyId: "c1", publishedAt: null }, "c2")).toBe(false);
  });

  it("у опубликованного бесхозного паспорта приглашать некому", () => {
    // Там и так правит любое залистованное предприятие, а подключить участника к ничьей
    // карточке мира значило бы взять её себе.
    expect(canInviteMembers({ ownerCompanyId: null, createdByCompanyId: "c1", publishedAt: new Date() }, "c1"))
      .toBe(false);
  });
});

describe("исход правки с участием", () => {
  it("подключённый правит прямо, непричастный — предложением", () => {
    expect(editKind(LIVE, COMPANY, null)).toBe("revision");
    expect(editKind(LIVE, COMPANY, { blocks: ["description"] })).toBe("member");
  });

  it("у черновика участник видит паспорт, а посторонний нет", () => {
    const draft: ProductGate = { ...LIVE, publishedAt: null };
    expect(editKind(draft, COMPANY, null)).toBe("forbidden");
    expect(editKind(draft, COMPANY, { blocks: ["media"] })).toBe("member");
  });

  it("хозяин остаётся `direct`, а снятый надзором паспорт не правит никто", () => {
    expect(editKind(LIVE, { ...COMPANY, id: "owner" }, null)).toBe("direct");
    expect(editKind({ ...LIVE, suspendedAt: new Date() }, COMPANY, { blocks: ["media"] })).toBe("forbidden");
  });

  it("у каждого отказа участника есть слова", () => {
    for (const code of [
      "not_steward",
      "blocks_required",
      "days_invalid",
      "user_not_found",
      "self_invite",
      "too_many_members",
      "too_many_invites",
      "not_pending",
      "reason_required",
    ]) {
      expect(EN.cabinetProducts.members.errors[code], code).toBeTruthy();
    }
  });
});

describe("решения о паспорте участнику не достаются", () => {
  const ROOT = join(process.cwd(), "src");

  /**
   * Исход `member` заведён отдельным нарочно: публикация, варианты, заявка на владение,
   * решения по предложениям и уроки курса проверяют `=== "direct"`, и участник ими не
   * проходит. Тест держит это правило по исходникам — забытое условие иначе тихо
   * открыло бы участнику подпись согласия.
   */
  it("публикация и состав семьи проверяют именно `direct`", () => {
    const files = [
      "app/actions/products.ts",
      "app/actions/product-variants.ts",
      "app/actions/courses.ts",
      "app/api/course-video/upload/route.ts",
    ];
    for (const rel of files) {
      const src = readFileSync(join(ROOT, rel), "utf8");
      const calls = [...src.matchAll(/editKind\([^)]*\)/g)].map((m) => m[0]);
      expect(calls.length, rel).toBeGreaterThan(0);
      for (const call of calls) {
        // Настоящее членство передаёт только правка содержания (`updateProduct`);
        // остальным положен `null` — это правило, а не забывчивость.
        if (call.includes("membership")) {
          expect(rel, `${rel}: ${call}`).toBe("app/actions/products.ts");
        } else {
          expect(call, rel).toContain("null");
        }
      }
    }
  });
});

describe("срок доступа из приглашения", () => {
  it("хранится числом и считается от принятия, а не от приглашения", () => {
    // Дефект, найденный живым прогоном ED: форма обещала «доступ на 90 дней», а участие
    // заводилось бессрочным — число не доезжало до строки участника.
    expect(accessDaysOf(90)).toBe(90);
    expect(accessDaysOf("90")).toBe(90);
    expect(accessDaysOf("")).toBeNull();
    expect(accessDaysOf(null)).toBeNull();
    // Негодное число — «без ограничения» не значит: его отвергает `accessExpiry` на
    // приглашении, и до строки оно не доходит вовсе.
    expect(accessDaysOf(900)).toBeNull();
    expect(accessExpiry(new Date("2026-12-07T00:00:00Z"), 900)).toEqual({ ok: false });
  });
});
