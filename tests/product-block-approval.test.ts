/**
 * Границы согласования блоков паспорта (ТЗ WPP 13.3, слайс EE).
 */
import { describe, expect, it } from "vitest";
import {
  activeApprovers,
  appendDecision,
  blockHash,
  blockSnapshot,
  blocksUnderApproval,
  canDecide,
  canonicalJson,
  commentOk,
  firstStep,
  hasDecider,
  nextStep,
  parsePatch,
  parseStep,
  splitChanges,
  stepsFor,
  type ApproverRow,
} from "@/lib/products/approval";

const NOW = new Date("2026-12-07T12:00:00Z");

function row(p: Partial<ApproverRow> = {}): ApproverRow {
  return { userId: "u1", block: "description", step: 1, selfApprove: false, expiresAt: null, revokedAt: null, ...p };
}

describe("живые полномочия", () => {
  it("отозванные и истёкшие не считаются", () => {
    const live = activeApprovers(
      [
        row({ userId: "ok" }),
        row({ userId: "revoked", revokedAt: new Date("2026-12-01T00:00:00Z") }),
        row({ userId: "expired", expiresAt: new Date("2026-12-06T00:00:00Z") }),
        row({ userId: "future", expiresAt: new Date("2026-12-08T00:00:00Z") }),
      ],
      NOW,
    );
    expect(live.map((r) => r.userId)).toEqual(["ok", "future"]);
  });

  it("очередь есть только у блока с живым согласующим", () => {
    expect(blocksUnderApproval([row({ block: "media" }), row({ block: "description" })])).toEqual([
      "description",
      "media",
    ]);
    expect(blocksUnderApproval([])).toEqual([]);
  });
});

describe("шаги согласования", () => {
  const live = [row({ userId: "a", step: 1 }), row({ userId: "b", step: 1 }), row({ userId: "c", step: 2 })];

  it("без повторов и по возрастанию", () => {
    expect(stepsFor(live, "description")).toEqual([1, 2]);
    expect(stepsFor(live, "media")).toEqual([]);
  });

  it("следующий шаг и конец очереди", () => {
    expect(firstStep([1, 2])).toBe(1);
    expect(firstStep([])).toBeNull();
    expect(nextStep([1, 2], 1)).toBe(2);
    expect(nextStep([1, 2], 2)).toBeNull();
    // Шаг заявки может не совпасть ни с одним назначением: администратор переставил
    // очередь, пока заявка ждала. Тогда берём ближайший следующий, а не падаем.
    expect(nextStep([1, 5], 3)).toBe(5);
  });
});

describe("расщепление сохранения", () => {
  const changes = [
    { field: "name", after: "новое имя" },
    { field: "description", after: "новый текст" },
    { field: "photos", after: ["a.jpg"] },
  ];

  it("без очереди всё пишется сразу", () => {
    const out = splitChanges(changes, []);
    expect(out.direct).toHaveLength(3);
    expect(out.queued).toEqual([]);
  });

  it("поля блока под очередью уезжают заявкой, остальные пишутся сразу", () => {
    const out = splitChanges(changes, ["description"]);
    expect(out.direct.map((c) => c.field)).toEqual(["name", "photos"]);
    expect(out.queued).toHaveLength(1);
    expect(out.queued[0].block).toBe("description");
    expect(out.queued[0].changes.map((c) => c.field)).toEqual(["description"]);
  });

  it("на каждый задетый блок своя заявка, в порядке реестра", () => {
    const out = splitChanges(changes, ["media", "description"]);
    expect(out.direct.map((c) => c.field)).toEqual(["name"]);
    expect(out.queued.map((q) => q.block)).toEqual(["description", "media"]);
  });

  it("поле вне всех блоков пишется прямо: очереди у него нет", () => {
    const out = splitChanges([{ field: "slug", after: "x" }], ["description"]);
    expect(out.direct.map((c) => c.field)).toEqual(["slug"]);
  });
});

describe("кто решает заявку", () => {
  const change = { block: "description", step: 1, status: "PENDING", userId: "author" };
  const live = [row({ userId: "mod", step: 1 }), row({ userId: "boss", step: 2 })];

  it("согласующий текущего шага — решает", () => {
    expect(canDecide(live, change, "mod")).toEqual({ ok: true });
  });

  it("чужой человек — не решает", () => {
    expect(canDecide(live, change, "stranger")).toEqual({ ok: false, reason: "not_approver" });
  });

  it("согласующий следующего шага ждёт своей очереди", () => {
    expect(canDecide(live, change, "boss")).toEqual({ ok: false, reason: "wrong_step" });
  });

  it("автор свою правку не решает", () => {
    const withAuthor = [...live, row({ userId: "author", step: 1 })];
    expect(canDecide(withAuthor, change, "author")).toEqual({ ok: false, reason: "self_approval" });
  });

  it("явное разрешение администратора снимает запрет", () => {
    const withSelf = [row({ userId: "author", step: 1, selfApprove: true })];
    expect(canDecide(withSelf, change, "author")).toEqual({ ok: true });
  });

  it("решённая заявка второго решения не принимает", () => {
    expect(canDecide(live, { ...change, status: "APPROVED" }, "mod")).toEqual({ ok: false, reason: "not_pending" });
  });

  it("решать некому — это видно до нажатия", () => {
    expect(hasDecider([row({ userId: "author", step: 1 })], change)).toBe(false);
    expect(hasDecider([row({ userId: "author", step: 1, selfApprove: true })], change)).toBe(true);
    expect(hasDecider(live, change)).toBe(true);
  });
});

describe("комментарий и шаг", () => {
  it("возврат без слов не принимается", () => {
    expect(commentOk("  ")).toBe(false);
    expect(commentOk("нет")).toBe(true);
    expect(commentOk(5)).toBe(false);
  });

  it("шаг — целое от 1 до потолка", () => {
    expect(parseStep("2")).toBe(2);
    expect(parseStep(0)).toBeNull();
    expect(parseStep(6)).toBeNull();
    expect(parseStep("1.5")).toBeNull();
    expect(parseStep("")).toBeNull();
  });
});

describe("снимок и хэш версии", () => {
  const product = {
    name: "Чай",
    description: "Описание",
    usage: null,
    ingredients: "лист",
    photos: ["a.jpg"],
    videoUrl: null,
  };

  it("снимок берёт только поля своего блока", () => {
    expect(blockSnapshot(product, "description")).toEqual({
      description: "Описание",
      usage: null,
      ingredients: "лист",
    });
  });

  it("каноническая запись не зависит от порядка ключей", () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
    expect(canonicalJson({ a: undefined })).toBe(canonicalJson({ a: null }));
  });

  it("хэш один у того же содержимого и разный у разного", () => {
    const base = { productId: "p1", block: "description", version: 1, prevHash: null as string | null };
    const h1 = blockHash({ ...base, snapshot: { description: "a", usage: null, ingredients: null } });
    const h2 = blockHash({ ...base, snapshot: { ingredients: null, usage: null, description: "a" } });
    const h3 = blockHash({ ...base, snapshot: { description: "b", usage: null, ingredients: null } });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it("цепочка: тот же снимок с другим предыдущим хэшем даёт другую версию", () => {
    const snapshot = { description: "a", usage: null, ingredients: null };
    const a = blockHash({ productId: "p1", block: "description", version: 2, prevHash: "aa", snapshot });
    const b = blockHash({ productId: "p1", block: "description", version: 2, prevHash: "bb", snapshot });
    expect(a).not.toBe(b);
  });
});

describe("разбор записей из базы", () => {
  it("патч принимает только известные поля паспорта", () => {
    expect(parsePatch([{ field: "description", after: "x" }, { field: "hack", after: 1 }, 5, null])).toEqual([
      { field: "description", before: null, after: "x" },
    ]);
    expect(parsePatch("нет")).toEqual([]);
  });

  it("решения дописываются, а не переписываются", () => {
    const first = appendDecision(null, {
      step: 1,
      userId: "u",
      name: "Имя",
      at: "2026-12-07T12:00:00.000Z",
      decision: "APPROVED",
      comment: null,
    });
    const second = appendDecision(first, {
      step: 2,
      userId: "v",
      name: "Второй",
      at: "2026-12-07T13:00:00.000Z",
      decision: "CHANGES_REQUESTED",
      comment: "поправьте",
    });
    expect(second).toHaveLength(2);
    expect(second[0].step).toBe(1);
  });
});
