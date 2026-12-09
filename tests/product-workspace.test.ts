/**
 * Рабочее пространство паспорта (слайс FF, ТЗ WPP 6.1) — чистые правила и границы.
 *
 * Главное, что здесь проверяется: недостающее не может остаться без блока (иначе человек
 * видит «паспорт не дотянут» и не знает, куда идти), заметка не пишется ссылкой и не
 * правится, а у каждого блока, заготовки задачи и кода отказа есть слова во всех
 * двенадцати языках — забытая подпись выходила бы на экран ключом (дефекты DG, DJ, BF).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCT_BLOCKS } from "@/lib/products/blocks";
import { passportLevel, type LevelInput } from "@/lib/products/level";
import {
  BLOCK_LEVEL,
  LEVEL_MISSING_CODES,
  blockCompleteness,
  blockOfMissing,
} from "@/lib/products/completeness";
import {
  DAILY_NOTES,
  MAX_MENTIONS,
  MAX_OPEN_NOTES,
  NOTE_CHARS,
  PRESET_BLOCK,
  TASK_PRESETS,
  canReopenNote,
  canResolveNote,
  noteMentions,
  validateNote,
} from "@/lib/products/notes";

const MESSAGES = join(process.cwd(), "messages");
const LOCALES = readdirSync(MESSAGES).filter((f) => f.endsWith(".json"));

function dict(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(MESSAGES, file), "utf8")) as Record<string, unknown>;
}

function at(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

const FULL: LevelInput = {
  kind: "GOODS",
  category: "food",
  name: "Чай",
  description: "x".repeat(200),
  photoCount: 2,
  documentCount: 1,
  usage: "Хранить в сухом месте",
  hasOrigin: true,
  attributes: [
    { key: "netWeight", value: "250", unit: "g" },
    { key: "shelfLife", value: "180", unit: "day" },
    { key: "storage", value: "в сухом месте" },
    { key: "allergens", value: "нет" },
    { key: "model", value: "T-1" },
    { key: "weight", value: "260", unit: "g" },
  ],
  attestations: 1,
};

describe("полнота по блокам", () => {
  it("у каждого кода недостающего есть блок", () => {
    for (const code of LEVEL_MISSING_CODES) {
      expect(blockOfMissing(code), code).not.toBeNull();
    }
    expect(blockOfMissing("attr:volume")).toBe("attributes");
  });

  it("подтверждения блоком правки не владеют", () => {
    // Их подписывает эксперт (FD), и в блоках правки им места нет.
    expect(blockOfMissing("attestation")).toBeNull();
  });

  it("полный паспорт: все блоки готовы, подтверждение есть", () => {
    const c = blockCompleteness(passportLevel(FULL));
    expect(c.blocks.every((b) => b.done)).toBe(true);
    expect(c.attestation.done).toBe(true);
    expect(c.unassigned).toEqual([]);
  });

  it("пустой паспорт: недостающее разложено по блокам, а не свалено в один", () => {
    const c = blockCompleteness(
      passportLevel({
        ...FULL,
        name: "",
        category: "",
        description: "",
        photoCount: 0,
        documentCount: 0,
        usage: null,
        hasOrigin: false,
        attributes: [],
        attestations: 0,
      }),
    );
    const by = Object.fromEntries(c.blocks.map((b) => [b.block, b.missing]));
    expect(by.general).toEqual(["name", "category"]);
    expect(by.media).toEqual(["photo"]);
    expect(by.description).toEqual(expect.arrayContaining(["description", "usageRules"]));
    expect(by.origin).toEqual(["origin"]);
    expect(by.documents).toEqual(["document"]);
    expect(c.attestation.done).toBe(false);
    expect(c.unassigned).toEqual([]);
  });

  it("поля шаблона уходят в характеристики", () => {
    // У занятия шаблон требует длительность и уровень (DG/DX).
    const c = blockCompleteness(
      passportLevel({ ...FULL, kind: "CLASS", category: "services", attributes: [] }),
    );
    const attrs = c.blocks.find((b) => b.block === "attributes");
    expect(attrs?.missing.every((m) => m.startsWith("attr:"))).toBe(true);
    expect(attrs?.missing.length).toBeGreaterThan(0);
  });

  it("уровень блока берётся из таблицы ТЗ, а не из порядка проверок", () => {
    expect(BLOCK_LEVEL.general).toBe(1);
    expect(BLOCK_LEVEL.media).toBe(1);
    expect(BLOCK_LEVEL.description).toBe(2);
    expect(BLOCK_LEVEL.attributes).toBe(2);
    expect(BLOCK_LEVEL.origin).toBe(3);
    expect(BLOCK_LEVEL.documents).toBe(3);
  });
});

describe("заметки на блоке", () => {
  const ctx = { openCount: 0, todayCount: 0, mentions: 0 };

  it("негодный блок, пустой текст и ссылка отвергаются своими словами", () => {
    expect(validateNote({ block: "nope", body: "x" }, ctx)).toMatchObject({ reason: "block_invalid" });
    expect(validateNote({ block: "media", body: "   " }, ctx)).toMatchObject({ reason: "body_required" });
    expect(validateNote({ block: "media", body: "см. https://evil.example" }, ctx)).toMatchObject({
      reason: "body_has_link",
    });
    expect(validateNote({ block: "media", body: "x".repeat(NOTE_CHARS + 1) }, ctx)).toMatchObject({
      reason: "body_too_long",
    });
  });

  it("потолки считаются до работы", () => {
    expect(validateNote({ block: "media", body: "ок" }, { ...ctx, openCount: MAX_OPEN_NOTES })).toMatchObject({
      reason: "open_limit",
    });
    expect(validateNote({ block: "media", body: "ок" }, { ...ctx, todayCount: DAILY_NOTES })).toMatchObject({
      reason: "daily_limit",
    });
    expect(
      validateNote({ block: "media", body: "ок" }, { ...ctx, mentions: MAX_MENTIONS + 1 }),
    ).toMatchObject({ reason: "too_many_mentions" });
  });

  it("годная заметка отдаёт обрезанный текст и разобранный блок", () => {
    expect(validateNote({ block: "documents", body: "  нет сертификата  " }, ctx)).toEqual({
      ok: true,
      block: "documents",
      body: "нет сертификата",
    });
  });

  it("упоминание зовёт только того, кто видит паспорт", () => {
    const people = [
      { userId: "u1", username: "marina" },
      { userId: "u2", username: "petr" },
    ];
    expect(noteMentions("@marina посмотри состав", people, "u2")).toEqual(["u1"]);
    // Себя не зовём, чужой логин остаётся текстом, почта упоминанием не является.
    expect(noteMentions("@petr я сам", people, "u2")).toEqual([]);
    expect(noteMentions("@someoneelse", people, "u2")).toEqual([]);
    expect(noteMentions("mail@marina.ru", people, "u2")).toEqual([]);
  });

  it("закрывает автор или правящий у стюарда, закрытую не закрыть дважды", () => {
    const mine = { authorUserId: "u1", companyId: "c1", resolvedAt: null };
    expect(canResolveNote(mine, { userId: "u1", stewardEditor: false })).toBe(true);
    // Зритель у стюарда вопрос не гасит: «снято» означает «сделано» (находка прогона FF).
    expect(canResolveNote(mine, { userId: "u2", stewardEditor: false })).toBe(false);
    expect(canResolveNote(mine, { userId: "u2", stewardEditor: true })).toBe(true);
    const closed = { ...mine, resolvedAt: new Date() };
    expect(canResolveNote(closed, { userId: "u1", stewardEditor: true })).toBe(false);
    expect(canReopenNote(closed, { userId: "u1", stewardEditor: false })).toBe(true);
    expect(canReopenNote(mine, { userId: "u1", stewardEditor: true })).toBe(false);
  });
});

describe("слова", () => {
  it("у каждого блока есть подпись во всех языках", () => {
    for (const file of LOCALES) {
      const d = dict(file);
      for (const block of PRODUCT_BLOCKS) {
        expect(at(d, `cabinetProducts.blocks.${block}`), `${file}:${block}`).toBeTruthy();
      }
    }
  });

  it("у каждого недостающего, заготовки и отказа есть слова во всех языках", () => {
    const codes = [...LEVEL_MISSING_CODES, "attestation"];
    const reasons = [
      "block_invalid",
      "body_required",
      "body_too_long",
      "body_has_link",
      "too_many_mentions",
      "open_limit",
      "daily_limit",
    ];
    for (const file of LOCALES) {
      const d = dict(file);
      // Подписи недостающего живут в `products.*` с слайса DG — своей копии у рабочего
      // пространства нет (болезнь BQ), и тест сторожит именно это.
      for (const code of codes) {
        expect(at(d, `products.levelMissing.${code}`), `${file}:${code}`).toBeTruthy();
        expect(at(d, `cabinetProducts.workspace.missing.${code}`), `${file}:${code} duplicate`).toBeFalsy();
      }
      for (const preset of TASK_PRESETS) {
        expect(at(d, `cabinetProducts.workspace.preset.${preset}`), `${file}:${preset}`).toBeTruthy();
      }
      for (const reason of reasons) {
        expect(at(d, `cabinetProducts.workspace.errors.${reason}`), `${file}:${reason}`).toBeTruthy();
      }
    }
  });

  it("каждая заготовка задачи чинит существующий блок", () => {
    for (const preset of TASK_PRESETS) {
      expect(PRODUCT_BLOCKS).toContain(PRESET_BLOCK[preset]);
    }
  });
});
