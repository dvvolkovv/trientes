import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CLOSABLE_MONTHS,
  checkClose,
  checkReopenReason,
  closableMonths,
  monthIsOver,
  monthKey,
  monthRange,
  parseMonth,
  parseSnapshot,
  snapshotDrift,
} from "@/lib/accounting/period";
import {
  ROLE_TEMPLATES,
  TEAM_SECTIONS,
  can,
  permissionsFor,
  type TeamSection,
} from "@/lib/company-team/permissions";

const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as Record<string, Record<string, never>>;

describe("месяц как ось закрытия", () => {
  it("разбирает только `YYYY-MM`", () => {
    expect(parseMonth("2026-11")).toBe("2026-11");
    expect(parseMonth(" 2026-01 ")).toBe("2026-01");
    expect(parseMonth("2026-13")).toBeNull();
    expect(parseMonth("2026-00")).toBeNull();
    expect(parseMonth("2026-1")).toBeNull();
    expect(parseMonth("ноябрь")).toBeNull();
    expect(parseMonth(42)).toBeNull();
  });

  it("границы месяца считаются в поясе, а не в UTC", () => {
    const { from, to } = monthRange("2026-03", "Europe/Prague");
    // Март 2026 в Праге начинается в 23:00 UTC 28 февраля (зимнее время, +1).
    expect(from.toISOString()).toBe("2026-02-28T23:00:00.000Z");
    // Переход на летнее время внутри месяца: апрель начинается в 22:00 UTC (+2).
    expect(to.toISOString()).toBe("2026-03-31T22:00:00.000Z");
  });

  it("месяц мгновения берётся в поясе предприятия", () => {
    // 1 января 00:30 по Праге — это ещё 31 декабря по UTC.
    const at = new Date("2026-12-31T23:30:00.000Z");
    expect(monthKey(at, "Europe/Prague")).toBe("2027-01");
    expect(monthKey(at, "UTC")).toBe("2026-12");
  });

  it("незавершившийся месяц закрыть нельзя", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    expect(monthIsOver("2026-11", now, "UTC")).toBe(true);
    expect(monthIsOver("2026-12", now, "UTC")).toBe(false);
    expect(monthIsOver("2027-01", now, "UTC")).toBe(false);
  });

  it("к закрытию предлагаются завершившиеся и не закрытые месяцы, свежие первыми", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const list = closableMonths(now, "UTC", ["2026-10"]);
    expect(list[0]).toBe("2026-11");
    expect(list).not.toContain("2026-12");
    expect(list).not.toContain("2026-10");
    expect(list.length).toBe(CLOSABLE_MONTHS - 1);
  });
});

describe("проверка закрытия", () => {
  const base = {
    accountingCurrency: "EUR",
    closed: [] as string[],
    now: new Date("2026-12-20T12:00:00.000Z"),
    tz: "UTC",
  };

  it("принимает завершившийся месяц при названной валюте учёта", () => {
    const res = checkClose({ month: "2026-11", note: "  сверено с выпиской  ", ...base });
    expect(res).toEqual({ ok: true, month: "2026-11", note: "сверено с выпиской" });
  });

  it("порядок отказов — порядок их силы", () => {
    // Негодный месяц старше всего прочего: без месяца и спрашивать нечего.
    expect(checkClose({ month: "нет", ...base, accountingCurrency: null })).toEqual({
      ok: false,
      reason: "month_invalid",
    });
    expect(checkClose({ month: "2026-12", ...base, accountingCurrency: null })).toEqual({
      ok: false,
      reason: "month_not_over",
    });
    expect(checkClose({ month: "2026-11", ...base, accountingCurrency: null })).toEqual({
      ok: false,
      reason: "currency_required",
    });
    expect(checkClose({ month: "2026-11", ...base, closed: ["2026-11"] })).toEqual({
      ok: false,
      reason: "already_closed",
    });
  });

  it("пустое примечание — это отсутствие примечания, а не пустая строка", () => {
    const res = checkClose({ month: "2026-11", note: "   ", ...base });
    expect(res).toEqual({ ok: true, month: "2026-11", note: null });
  });

  it("открытие обратно требует причины", () => {
    expect(checkReopenReason("")).toEqual({ ok: false, reason: "reason_required" });
    expect(checkReopenReason("ок")).toEqual({ ok: false, reason: "reason_required" });
    expect(checkReopenReason("  нашли пропущенный чек  ")).toEqual({
      ok: true,
      reason: "нашли пропущенный чек",
    });
  });
});

describe("снимок и расхождение", () => {
  const snap = {
    currency: "EUR",
    accounts: [{ account: "REVENUE", debit: 0, credit: 100 }],
    docs: 3,
  };

  it("разбирает только свою форму", () => {
    expect(parseSnapshot(snap)?.docs).toBe(3);
    expect(parseSnapshot({ currency: "EUR" })).toBeNull();
    expect(parseSnapshot(null)).toBeNull();
  });

  it("совпавший пересчёт расхождением не считается", () => {
    expect(snapshotDrift(snap, { accounts: snap.accounts, docs: 3 }).drifted).toBe(false);
  });

  it("изменившиеся суммы и число документов — расхождение, и оно называется числом", () => {
    expect(snapshotDrift(snap, { accounts: [{ account: "REVENUE", debit: 0, credit: 90 }], docs: 3 }).drifted).toBe(
      true,
    );
    const docs = snapshotDrift(snap, { accounts: snap.accounts, docs: 2 });
    expect(docs.drifted).toBe(true);
    expect(docs.docsBefore).toBe(3);
    expect(docs.docsNow).toBe(2);
  });

  it("снимка нет — расхождения не утверждаем", () => {
    expect(snapshotDrift(null, { accounts: [], docs: 5 }).drifted).toBe(false);
  });
});

describe("право `tax`", () => {
  it("раздел заведён и отличается от существующих", () => {
    expect(TEAM_SECTIONS).toContain("tax");
    expect(new Set(TEAM_SECTIONS).size).toBe(TEAM_SECTIONS.length);
  });

  it("входит в наследие фазы 10: у легаси-редактора налоговый режим не отнимается", () => {
    const legacy = permissionsFor({ role: "EDITOR", rolePermissions: null });
    expect(can(legacy, "tax", "EDIT")).toBe(true);
    const legacyView = permissionsFor({ role: "VIEWER", rolePermissions: null });
    expect(can(legacyView, "tax", "VIEW")).toBe(true);
    expect(can(legacyView, "tax", "EDIT")).toBe(false);
  });

  it("владелец правит налоговые настройки по построению", () => {
    expect(can(permissionsFor({ role: "OWNER", rolePermissions: null }), "tax", "EDIT")).toBe(true);
  });

  it("шаблон консультанта несёт только бухгалтерию: ни кассы, ни витрины, ни цены", () => {
    const advisor = ROLE_TEMPLATES.find((r) => r.key === "advisor");
    expect(advisor).toBeDefined();
    expect(advisor?.permissions.tax).toBe("EDIT");
    expect(advisor?.permissions.reports).toBe("EDIT");
    for (const forbidden of ["sales", "card", "pricing", "points", "warehouses", "hiring"] as TeamSection[]) {
      expect(advisor?.permissions[forbidden]).toBeUndefined();
    }
  });

  it("бухгалтер предприятия ведёт налоговые настройки, кассир — нет", () => {
    const accountant = ROLE_TEMPLATES.find((r) => r.key === "accountant");
    expect(accountant?.permissions.tax).toBe("EDIT");
    const cashier = ROLE_TEMPLATES.find((r) => r.key === "cashier");
    expect(cashier?.permissions.tax).toBeUndefined();
  });

  it("у каждого раздела и шаблона есть подпись", () => {
    const roles = (en.cabinetTeam as unknown as { roles: { sections: Record<string, string>; templates: Record<string, string> } }).roles;
    const sections = roles.sections;
    for (const section of TEAM_SECTIONS) expect(sections[section], section).toBeTruthy();
    const templates = roles.templates;
    for (const tpl of ROLE_TEMPLATES) expect(templates[tpl.key], tpl.key).toBeTruthy();
  });
});

describe("охранник стоит в самих дверях записи", () => {
  /**
   * Пути в закрытый месяц ровно три (разбор спеки, раздел 3). Дверь, меняющая факты
   * прошлого, обязана звать охранника: проверка на экране её не охраняет (дыра BA).
   */
  const DOORS = [
    "src/lib/sales/cancel.ts",
    "src/app/actions/crypto-ledger.ts",
    // Слайс JQ: решение по акту списания меняет проводку месяца, в котором акт составлен.
    "src/lib/warehouse/write-off-write.ts",
  ];

  it("отмена чека и книга монет спрашивают закрытый месяц", () => {
    for (const door of DOORS) {
      const src = readFileSync(door, "utf8");
      expect(src.includes("closedMonthAt"), door).toBe(true);
    }
  });

  it("удаление строки книги тоже под охраной, а не только запись", () => {
    const src = readFileSync("src/app/actions/crypto-ledger.ts", "utf8");
    const deleteBody = src.slice(src.indexOf("export async function deleteCryptoOp"));
    expect(deleteBody.includes("closedMonthAt")).toBe(true);
  });
});

describe("слова", () => {
  it("у каждого кода отказа закрытия есть строка", () => {
    const errors = (en.cabinetAccounting as unknown as { period: { error: Record<string, string> } }).period.error;
    for (const code of [
      "month_invalid",
      "month_not_over",
      "currency_required",
      "already_closed",
      "not_found",
      "forbidden",
      "unauth",
      "reason_required",
    ]) {
      expect(errors[code], code).toBeTruthy();
    }
  });

  it("обе двери, которые гасит закрытый месяц, объясняют отказ своими словами", () => {
    const sales = (en.cabinetSales as unknown as { error: Record<string, string> }).error;
    const returns = (en.cabinetReturns as unknown as { error: Record<string, string> }).error;
    const crypto = (en.cabinetCrypto as unknown as { error: Record<string, string> }).error;
    expect(sales.period_closed).toBeTruthy();
    expect(returns.period_closed).toBeTruthy();
    expect(crypto.period_closed).toBeTruthy();
  });
});
