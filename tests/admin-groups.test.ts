import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import {
  ADMIN_GROUPS,
  ADMIN_GROUP_ICON,
  ADMIN_TABS,
  adminGroupLabelKey,
  groupOfTab,
  tabByKey,
  tabsOfGroup,
} from "@/lib/admin-tabs";
import { ADMIN_SECTIONS, adminSectionLabelKey } from "@/lib/admin-sections";
import { ADMIN_TAB_STRIP } from "@/lib/admin-ui";
import { LINE_ICON_PATHS } from "@/lib/ui/line-icons";
import { QUEUES } from "@/lib/cases/queues";
import { requirementFor } from "@/lib/authz/map";
import { parseInboxFilter, inboxHref, overdueWhere, sortInbox, subjectTypesFor } from "@/lib/cases/inbox";
import { slaState } from "@/lib/cases/sla";
import { SUPPORTED_LOCALES } from "@/lib/locales";

function lookup(dict: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((node, key) => {
    if (!node || typeof node !== "object") return undefined;
    return (node as Record<string, unknown>)[key];
  }, dict);
}

describe("группы админки", () => {
  it("у каждого раздела группа из реестра", () => {
    for (const tab of ADMIN_TABS) {
      expect(ADMIN_GROUPS, tab.key).toContain(tab.group);
    }
  });

  it("каждый раздел есть в реестре палитры и имеет свою страницу на диске", () => {
    const dirs = new Set(readdirSync("src/app/[locale]/admin", { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name));
    for (const tab of ADMIN_TABS) {
      expect(ADMIN_SECTIONS.some((s) => s.key === tab.key), `${tab.key} в палитре`).toBe(true);
      expect(dirs.has(tab.path), `${tab.key} → ${tab.path}`).toBe(true);
    }
  });

  // Свой срок: тест импортирует тринадцать словарей по мегабайту, и под нагрузкой
  // полного прогона пяти секунд не хватает (прецедент `tests/json-ld.test.ts` в CW).
  it("у каждой группы есть подпись во всех языках и знак из набора", { timeout: 60_000 }, async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dict = (await import(`../messages/${locale}.json`)).default;
      for (const group of ADMIN_GROUPS) {
        expect(typeof lookup(dict, `admin.groups.${group}`), `${locale} ${group}`).toBe("string");
      }
    }
    for (const group of ADMIN_GROUPS) {
      expect(Object.keys(LINE_ICON_PATHS), group).toContain(ADMIN_GROUP_ICON[group]);
    }
  });

  it("группа с одним разделом носит его имя, с двумя — своё", () => {
    // Полосы разделов при одном разделе нет (правило DY), и имя группы прятало
    // бы то, что за кнопкой: владелец искал «Лояльность», а видел «Деньги и
    // споры» (22.12.2026).
    expect(adminGroupLabelKey("money", ["loyalty"])).toBe(adminSectionLabelKey("loyalty"));
    expect(adminGroupLabelKey("money", ["loyalty", "disputes"])).toBe("groups.money");
    expect(adminGroupLabelKey("inbox", [])).toBe("groups.inbox");
  });

  it("полоса кнопок переносится, а не прокручивается вбок", () => {
    // Живой замер 22.12.2026: пять групп — 886 px в окне 358 px, и кнопка пятой
    // группы стояла за правым краем целиком. Скрытая кнопка читается как
    // отсутствующая (BG, BK).
    expect(ADMIN_TAB_STRIP).toContain("flex-wrap");
    expect(ADMIN_TAB_STRIP).not.toContain("overflow-x-auto");
  });

  it("подпись раздела одна на полосу, палитру и заголовок", () => {
    // Своя строка `tabs.appearance` рядом с заголовком «Цвета разделов» была бы
    // двумя именами одной вещи (болезнь BQ).
    expect(adminSectionLabelKey("appearance")).toBe("appearance.title");
    expect(adminSectionLabelKey("inbox")).toBe("tabs.inbox");
  });

  it("у каждого раздела есть подпись закладки во всех языках", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dict = (await import(`../messages/${locale}.json`)).default;
      for (const tab of ADMIN_TABS) {
        if (tab.strip === false) continue;
        const path = `admin.${adminSectionLabelKey(tab.key)}`;
        expect(typeof lookup(dict, path), `${locale} ${tab.key} → ${path}`).toBe("string");
      }
    }
  });

  it("у каждой группы есть хотя бы один раздел", () => {
    // До слайса IE «Деньги и споры» стояла пустой и не рисовалась; теперь в ней
    // программа лояльности. Пустых групп не осталось, и это проверяется:
    // группа без единого раздела — кнопка, за которой ничего нет (правило BI).
    for (const group of ADMIN_GROUPS) {
      expect(tabsOfGroup(group).length, group).toBeGreaterThan(0);
    }
    expect(tabsOfGroup("money").map((t) => t.key)).toContain("loyalty");
  });

  it("скрытый из полосы раздел всё равно даёт подсветку группы", () => {
    expect(tabByKey("notifications")?.strip).toBe(false);
    expect(tabsOfGroup("inbox").some((t) => t.key === "notifications")).toBe(false);
    expect(groupOfTab("notifications")).toBe("inbox");
  });

  it("неизвестный ключ раздела читается как «Входящие», а не падает", () => {
    expect(groupOfTab("нет такого")).toBe("inbox");
  });

  it("у «Входящих» есть требование в карте прав", () => {
    expect(requirementFor("adminInbox")?.need).toBe("staff");
  });
});

describe("отбор входящих", () => {
  const allowed = ["companies", "points"] as const;

  it("очередь вне выданных читается как «без отбора»", () => {
    expect(parseInboxFilter({ queue: "kyb" }, [...allowed]).queue).toBe(null);
    expect(parseInboxFilter({ queue: "нет такой" }, [...allowed]).queue).toBe(null);
    expect(parseInboxFilter({ queue: "points" }, [...allowed]).queue).toBe("points");
  });

  it("свои и просроченные — только при «1»", () => {
    expect(parseInboxFilter({ mine: "1", late: "1" }, [...allowed])).toEqual({
      queue: null,
      mine: true,
      late: true,
    });
    expect(parseInboxFilter({ mine: "yes" }, [...allowed]).mine).toBe(false);
  });

  it("видны только типы дел выданных очередей", () => {
    const types = subjectTypesFor([...allowed], null);
    expect(types).toContain("COMPANY");
    expect(types).toContain("COMPANY_REVISION");
    expect(types).toContain("POINT");
    expect(types).not.toContain("KYB");
    // Отбор по одной очереди сужает ещё сильнее.
    expect(subjectTypesFor([...allowed], "points")).toEqual(["POINT"]);
    // Ни одной выданной очереди — ни одного типа: пустой список не означает «все».
    expect(subjectTypesFor([], null)).toEqual([]);
  });

  it("каждая очередь отвечает хотя бы за один тип дела", () => {
    for (const q of QUEUES) {
      expect(subjectTypesFor([q.key], null).length, q.key).toBeGreaterThan(0);
    }
  });

  it("условие просрочки согласовано с правилом срока", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const where = overdueWhere(now);
    expect(where).toEqual({ dueAt: { lt: now }, clockStoppedAt: null });
    // То же дело по правилу `slaState`: срок прошёл и часы идут — «late».
    const late = slaState({
      now,
      dueAt: new Date("2026-12-17T12:00:00Z"),
      slaSeconds: 86400,
      clockStoppedAt: null,
    });
    expect(late.state).toBe("late");
    // Остановленные часы просрочкой не считаются ни там, ни там.
    const paused = slaState({
      now,
      dueAt: new Date("2026-12-17T12:00:00Z"),
      slaSeconds: 86400,
      clockStoppedAt: new Date("2026-12-16T12:00:00Z"),
    });
    expect(paused.state).toBe("paused");
  });

  it("порядок: просроченные первыми, остановленные часы в конце", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const rows = [
      { id: "ok", dueAt: new Date("2026-12-25T12:00:00Z"), slaSeconds: 864000, clockStoppedAt: null },
      {
        id: "paused",
        dueAt: new Date("2026-12-10T12:00:00Z"),
        slaSeconds: 864000,
        clockStoppedAt: new Date("2026-12-09T12:00:00Z"),
      },
      { id: "late", dueAt: new Date("2026-12-16T12:00:00Z"), slaSeconds: 864000, clockStoppedAt: null },
      { id: "warn", dueAt: new Date("2026-12-18T14:00:00Z"), slaSeconds: 864000, clockStoppedAt: null },
    ];
    expect(sortInbox(rows, now).map((r) => r.id)).toEqual(["late", "warn", "ok", "paused"]);
  });

  it("ссылка отбора собирается одним автором", () => {
    expect(inboxHref("ru", { queue: null, mine: false, late: false })).toBe("/ru/admin/inbox");
    expect(inboxHref("ru", { queue: "points", mine: true, late: true })).toBe(
      "/ru/admin/inbox?queue=points&mine=1&late=1",
    );
  });
});
