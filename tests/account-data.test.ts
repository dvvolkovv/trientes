import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PERSONAL_SURFACE } from "@/lib/account/surface";
import { deletionBlockers, type DeletionFacts } from "@/lib/account/deletion";
import { exportFileName } from "@/lib/account/export";

const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");

/** Модели со связью на `User` и действие при удалении — читаем прямо из схемы. */
function userLinkedModels(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const block of schema.split(/\nmodel /).slice(1)) {
    const name = block.split(/\s/)[0]!;
    for (const line of block.split("\n")) {
      if (!/\bUser\b/.test(line) || !/@relation/.test(line) || !/fields:/.test(line)) continue;
      const explicit = /onDelete:\s*(\w+)/.exec(line);
      const optional = /User\?/.test(line);
      const action = explicit ? explicit[1]! : optional ? "SetNull" : "Restrict";
      const set = out.get(name) ?? new Set<string>();
      set.add(action);
      out.set(name, set);
    }
  }
  return out;
}

describe("личные данные: реестр и схема", () => {
  const models = userLinkedModels();

  it("реестр покрывает каждую модель со связью на User", () => {
    // Граница слайса FG: новая модель с личными данными обязана получить решение —
    // входит она в выгрузку или нет. Иначе выгрузка «всего о человеке» тихо станет
    // неполной, и узнать об этом будет негде.
    const missing = [...models.keys()].filter((m) => !(m in PERSONAL_SURFACE));
    expect(missing, `нет решения в PERSONAL_SURFACE: ${missing.join(", ")}`).toEqual([]);
  });

  it("в реестре нет моделей, которых в схеме не осталось", () => {
    const extra = Object.keys(PERSONAL_SURFACE).filter((m) => !models.has(m));
    expect(extra, `лишние в реестре: ${extra.join(", ")}`).toEqual([]);
  });

  it("ни одной связи RESTRICT: иначе человека нельзя удалить вовсе", () => {
    // Единственная такая связь (журнал аудита) снята в слайсе FG. Новая RESTRICT
    // заперла бы право на удаление молча — падаем на сборке, а не на живом прогоне.
    const restrict = [...models].filter(([, acts]) => acts.has("Restrict")).map(([m]) => m);
    expect(restrict, `RESTRICT на User: ${restrict.join(", ")}`).toEqual([]);
  });

  it("у каждой невыгружаемой области названа причина из закрытого списка", () => {
    const allowed = new Set(["secret", "journal", "serviceRow", "otherParty"]);
    for (const [model, entry] of Object.entries(PERSONAL_SURFACE)) {
      if (entry.included) continue;
      expect(allowed.has(entry.why), `${model}: ${entry.why}`).toBe(true);
    }
  });
});

describe("препятствия удаления", () => {
  const clean: DeletionFacts = {
    role: "USER",
    staffActive: false,
    ownedCompanies: [],
    liveServiceOrders: 0,
    liveEmployment: 0,
  };

  it("у обычного посетителя препятствий нет", () => {
    expect(deletionBlockers(clean)).toEqual([]);
  });

  it("владение предприятием держит удаление и называет предприятия", () => {
    const blockers = deletionBlockers({
      ...clean,
      ownedCompanies: [{ id: "c1", name: "Лавка" }],
    });
    expect(blockers).toEqual([{ code: "owns_company", companies: [{ id: "c1", name: "Лавка" }] }]);
  });

  it("сотрудник платформы и носитель роли выше посетителя удалить себя не могут", () => {
    expect(deletionBlockers({ ...clean, staffActive: true })[0]?.code).toBe("platform_staff");
    expect(deletionBlockers({ ...clean, role: "OWNER" })[0]?.code).toBe("platform_staff");
    expect(deletionBlockers({ ...clean, role: "STAFF" })[0]?.code).toBe("platform_staff");
  });

  it("живой заказ услуги держит удаление, а отозванный доступ сотрудника — нет", () => {
    expect(deletionBlockers({ ...clean, liveServiceOrders: 2 })).toEqual([
      { code: "live_service_order", count: 2 },
    ]);
    // Доступ снят владельцем — человек снова посетитель и вправе уйти.
    expect(deletionBlockers({ ...clean, role: "USER", staffActive: false })).toEqual([]);
  });

  it("живой трудовой договор держит удаление: у него вторая сторона и срок предупреждения", () => {
    expect(deletionBlockers({ ...clean, liveEmployment: 1 })).toEqual([
      { code: "live_employment", count: 1 },
    ]);
  });

  it("препятствия складываются, а не прячут друг друга", () => {
    const blockers = deletionBlockers({
      role: "STAFF",
      staffActive: true,
      ownedCompanies: [{ id: "c1", name: "Лавка" }],
      liveServiceOrders: 1,
      liveEmployment: 0,
    });
    expect(blockers.map((b) => b.code)).toEqual([
      "owns_company",
      "platform_staff",
      "live_service_order",
    ]);
  });
});

describe("имя файла выгрузки", () => {
  it("несёт имя входа и дату, а чужих знаков не пропускает", () => {
    const at = new Date("2026-12-09T10:00:00Z");
    expect(exportFileName("anna_k", at)).toBe("trientes-my-data-anna_k-2026-12-09.json");
    expect(exportFileName("../../etc/passwd", at)).toBe("trientes-my-data-etcpasswd-2026-12-09.json");
    expect(exportFileName(null, at)).toBe("trientes-my-data-account-2026-12-09.json");
  });
});

describe("выгрузка вычёркивает секреты, а не перечисляет поля руками", () => {
  it("ключи доступа не выходят ни под каким именем", async () => {
    const { scrubForExport } = await import("@/lib/account/export");
    const row = {
      id: "u1",
      email: "anna@example.org",
      passwordHash: "$2a$12$…",
      ticketHash: "deadbeef",
      sessionToken: "abc",
      secretKey: "s",
      signature: "sig",
      nested: { codeHash: "x", label: "видно" },
    };
    const out = scrubForExport(row) as Record<string, unknown>;
    expect(Object.keys(out).sort()).toEqual(["email", "id", "nested"]);
    expect(out.nested).toEqual({ label: "видно" });
  });

  it("чужой человек вычёркивается там, где у строки две стороны", async () => {
    const { scrubForExport } = await import("@/lib/account/export");
    const out = scrubForExport({ id: "v1", viewerUserId: "someone", companyId: "c1" }, [
      "viewerUserId",
    ]) as Record<string, unknown>;
    expect(out).toEqual({ id: "v1", companyId: "c1" });
  });

  it("даты уходят строкой ISO, а не объектом", async () => {
    const { scrubForExport } = await import("@/lib/account/export");
    const out = scrubForExport({ createdAt: new Date("2026-12-09T10:00:00Z") }) as Record<string, unknown>;
    expect(out.createdAt).toBe("2026-12-09T10:00:00.000Z");
  });
});

describe("денежные числа в выгрузке читаемы", () => {
  it("Decimal уходит строкой, а не внутренним видом Prisma", async () => {
    const { Prisma } = await import("@prisma/client");
    const { scrubForExport } = await import("@/lib/account/export");
    const out = scrubForExport({ total: new Prisma.Decimal("9.50") }) as Record<string, unknown>;
    expect(out.total).toBe("9.5");
  });
});
