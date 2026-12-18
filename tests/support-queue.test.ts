import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import en from "../messages/en.json";
import {
  SUPPORT_TOPICS,
  isSupportTopic,
  parseSupportInput,
  supportCaseTitle,
  SUPPORT_BODY_MIN,
  SUPPORT_BODY_MAX,
  SUPPORT_PER_DAY,
  SUPPORT_OPEN_MAX,
} from "../src/lib/support/rules";
import {
  SINGLE_SIGN_OFF,
  needsSecondSignature,
  approvalBlockers,
  isSoleSignOff,
} from "../src/lib/cases/approval";
import { QUEUES } from "../src/lib/cases/queues";
import { SLA_BUSINESS_DAYS } from "../src/lib/cases/sla";
import { CHECKLISTS } from "../src/lib/cases/checklists";
import { SUBJECT_QUEUES } from "../src/lib/authz/map";
import { presetGrants, STAFF_PRESETS } from "../src/lib/staff/presets";
import { PERSONAL_SURFACE } from "../src/lib/account/surface";

const base = { todayCount: 0, openCount: 0 };

describe("обращение в поддержку: разбор", () => {
  it("тема обязана быть из реестра", () => {
    expect(isSupportTopic("PAYMENT")).toBe(true);
    expect(isSupportTopic("payment")).toBe(false);
    expect(isSupportTopic("WHATEVER")).toBe(false);
    expect(parseSupportInput({ ...base, topic: "nope", body: "x".repeat(30) })).toEqual({
      ok: false,
      reason: "topic_invalid",
    });
  });

  it("слишком короткий и слишком длинный текст отвергаются своими словами", () => {
    expect(parseSupportInput({ ...base, topic: "ORDER", body: "коротко" })).toEqual({
      ok: false,
      reason: "body_too_short",
    });
    expect(
      parseSupportInput({ ...base, topic: "ORDER", body: "y".repeat(SUPPORT_BODY_MAX + 1) }),
    ).toEqual({ ok: false, reason: "body_too_long" });
  });

  it("пробелы по краям не считаются текстом", () => {
    const body = `   ${"x".repeat(SUPPORT_BODY_MIN)}   `;
    const res = parseSupportInput({ ...base, topic: "OTHER", body });
    expect(res.ok && res.value.body.length).toBe(SUPPORT_BODY_MIN);
  });

  it("пределы суток и открытых считаются до работы", () => {
    const body = "x".repeat(40);
    expect(
      parseSupportInput({ topic: "ACCOUNT", body, todayCount: SUPPORT_PER_DAY, openCount: 0 }),
    ).toEqual({ ok: false, reason: "daily_limit" });
    expect(
      parseSupportInput({ topic: "ACCOUNT", body, todayCount: 0, openCount: SUPPORT_OPEN_MAX }),
    ).toEqual({ ok: false, reason: "open_limit" });
  });

  it("ссылку в тексте не запрещаем: получатель — мы сами", () => {
    const res = parseSupportInput({
      ...base,
      topic: "ORDER",
      body: "заказ не пришёл: https://trientes.org/ru/order/42",
    });
    expect(res.ok).toBe(true);
  });

  it("заголовок дела читается глазом и обрезан по длине", () => {
    const title = supportCaseTitle("PAYMENT", `  платёж\n  завис   надолго  ${"я".repeat(200)}`);
    expect(title.startsWith("PAYMENT: платёж завис надолго")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(80 + "PAYMENT: ".length);
  });
});

describe("обращение в поддержку: место в механизме дел", () => {
  it("очередь, срок и лист проверок заведены", () => {
    const queue = QUEUES.find((q) => q.key === "support");
    expect(queue?.subjectTypes).toEqual(["SUPPORT"]);
    expect(SLA_BUSINESS_DAYS.SUPPORT).toBe(2);
    // Правило AP: у типа дела есть обязательный пункт — подпись ни за что не ставят.
    expect(CHECKLISTS.SUPPORT.some((c) => c.required)).toBe(true);
  });

  it("право на решение идёт через свою очередь", () => {
    expect(SUBJECT_QUEUES.SUPPORT).toEqual(["support"]);
  });

  it("у каждой темы есть подпись", () => {
    for (const topic of SUPPORT_TOPICS) {
      expect(typeof (en.support.topic as Record<string, string>)[topic], topic).toBe("string");
    }
    // И лишних подписей нет: тема, которой нет в реестре, не должна жить в словаре.
    expect(Object.keys(en.support.topic).sort()).toEqual([...SUPPORT_TOPICS].sort());
  });

  it("обращение входит в выгрузку данных человека", () => {
    expect(PERSONAL_SURFACE.SupportTicket).toEqual({ included: true });
  });

  it("шаблон роли «Поддержка» даёт свою очередь и только смотреть остальное", () => {
    expect(STAFF_PRESETS.some((p) => p.key === "support")).toBe(true);
    const grants = presetGrants("support");
    expect(grants.support).toBe("APPROVE");
    expect(grants.kyb).toBe("VIEW");
    expect(typeof en.admin.staff.access.presets.support).toBe("string");
  });
});

describe("вторая подпись: кому она не нужна", () => {
  it("список назван и в нём только обращения", () => {
    expect(SINGLE_SIGN_OFF).toEqual(["SUPPORT"]);
    expect(needsSecondSignature("SUPPORT")).toBe(false);
    expect(needsSecondSignature("COMPANY")).toBe(true);
    expect(needsSecondSignature("KYB")).toBe(true);
  });

  it("проверивший закрывает обращение сам, даже когда есть второй сотрудник", () => {
    const gate = {
      requiredPending: 0,
      resubmitDocs: 0,
      reviewedById: "u1",
      meId: "u1",
      otherApproversCount: 3,
      singleSignOff: true,
    };
    expect(approvalBlockers(gate)).toEqual([]);
    // Отметки «утверждено одним лицом» тут не ставим: второй сотрудник есть, он
    // просто не требуется, и «второго не было» было бы неправдой в журнале.
    expect(isSoleSignOff(gate)).toBe(false);
  });

  it("у заявки правило четырёх глаз не ослаблено", () => {
    const gate = {
      requiredPending: 0,
      resubmitDocs: 0,
      reviewedById: "u1",
      meId: "u1",
      otherApproversCount: 3,
    };
    expect(approvalBlockers(gate)).toEqual(["same_person"]);
  });

  it("лист проверок держит закрытие и у обращения", () => {
    expect(
      approvalBlockers({
        requiredPending: 1,
        resubmitDocs: 0,
        reviewedById: "u1",
        meId: "u2",
        otherApproversCount: 1,
        singleSignOff: true,
      }),
    ).toEqual(["checks_pending"]);
  });
});

describe("слова решения и раздела дела", () => {
  it("у обращения свои подписи кнопок, а не «одобрить / отклонить»", () => {
    const d = en.admin.case.decision.support;
    expect(typeof d.approve).toBe("string");
    expect(typeof d.reject).toBe("string");
    expect(d.approve).not.toBe(en.admin.case.decision.approve);
    expect(d.reject).not.toBe(en.admin.case.decision.reject);
  });

  it("у каждого кода отказа формы есть свои слова", () => {
    const codes = [
      "topic_invalid",
      "body_too_short",
      "body_too_long",
      "daily_limit",
      "open_limit",
      "failed",
    ];
    for (const code of codes) {
      expect(typeof (en.cabinetSupport.error as Record<string, string>)[code], code).toBe("string");
    }
  });

  it("у каждого состояния обращения есть подпись", () => {
    for (const state of ["open", "waitingYou", "resolved", "closed"]) {
      expect(typeof (en.cabinetSupport.state as Record<string, string>)[state], state).toBe(
        "string",
      );
    }
  });
});

describe("одна дверь закрытия обращения", () => {
  it("состояние тикета правит только `settleSupportTicket`", () => {
    const files = [
      "src/app/actions/support.ts",
      "src/lib/support/read.ts",
      "src/lib/cases/decide.ts",
      "src/app/[locale]/admin/cases/[id]/page.tsx",
    ];
    for (const file of files) {
      const text = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      expect(/supportTicket\.update/.test(text), file).toBe(false);
    }
    const settle = readFileSync("src/app/actions/support-decision.ts", "utf8");
    expect(/supportTicket\.update/.test(settle)).toBe(true);
  });
});
