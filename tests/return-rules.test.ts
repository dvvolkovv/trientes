import { describe, expect, it } from "vitest";
import {
  DECISIONS_NEEDING_NOTE,
  RETURN_DECISIONS,
  RETURN_REASONS,
  canAnswerReturn,
  canOpenDispute,
  canOpenReturn,
  parseAnswer,
  parseReturnForm,
  parseReturnPhotos,
  returnState,
  returnWindow,
} from "@/lib/returns/rules";

const DAY = 86_400_000;
const sold = new Date("2026-12-01T10:00:00Z");

describe("окно возврата", () => {
  it("берёт срок из снимка правил той покупки, а не из нынешних полей продавца", () => {
    const w = returnWindow({
      soldAt: sold,
      termsDays: 30,
      sellerDays: 14,
      legalDays: 7,
      now: new Date("2026-12-20T10:00:00Z"),
    });
    expect(w.source).toBe("terms");
    expect(w.days).toBe(30);
    expect(w.open).toBe(true);
  });

  it("снимка нет — нынешняя лестница продавца", () => {
    const w = returnWindow({ soldAt: sold, termsDays: null, sellerDays: 14, legalDays: 7, now: sold });
    expect(w.source).toBe("seller");
    expect(w.days).toBe(14);
  });

  it("своего срока нет вовсе — законный минимум страны", () => {
    const w = returnWindow({ soldAt: sold, termsDays: null, sellerDays: null, legalDays: 14, now: sold });
    expect(w.source).toBe("legal");
  });

  it("не названо ни одного срока — окна нет, и это не ноль дней", () => {
    const w = returnWindow({ soldAt: sold, termsDays: null, sellerDays: null, legalDays: null, now: sold });
    expect(w.days).toBeNull();
    expect(w.until).toBeNull();
    expect(w.open).toBe(false);
  });

  it("срок истёк — окно закрыто", () => {
    const w = returnWindow({
      soldAt: sold,
      termsDays: 14,
      sellerDays: null,
      legalDays: null,
      now: new Date(sold.getTime() + 15 * DAY),
    });
    expect(w.open).toBe(false);
  });
});

describe("кто может подать", () => {
  const openWindow = { days: 14, source: "terms" as const, until: new Date(sold.getTime() + 14 * DAY), open: true };

  it("только покупатель этого чека", () => {
    const res = canOpenReturn({
      sale: { status: "COMPLETED", buyerUserId: "u1" },
      viewerId: "u2",
      hasRequest: false,
      window: openWindow,
    });
    expect(res).toEqual({ ok: false, reason: "not_buyer" });
  });

  it("заявка на чек ровно одна", () => {
    const res = canOpenReturn({
      sale: { status: "COMPLETED", buyerUserId: "u1" },
      viewerId: "u1",
      hasRequest: true,
      window: openWindow,
    });
    expect(res).toEqual({ ok: false, reason: "already_requested" });
  });

  it("отменённый чек возвращать нечему", () => {
    const res = canOpenReturn({
      sale: { status: "CANCELLED", buyerUserId: "u1" },
      viewerId: "u1",
      hasRequest: false,
      window: openWindow,
    });
    expect(res).toEqual({ ok: false, reason: "sale_cancelled" });
  });

  it("окна нет — отказ называется своими словами, а не молчанием", () => {
    const res = canOpenReturn({
      sale: { status: "COMPLETED", buyerUserId: "u1" },
      viewerId: "u1",
      hasRequest: false,
      window: { days: null, source: null, until: null, open: false },
    });
    expect(res).toEqual({ ok: false, reason: "no_window" });
  });

  it("живое окно и свой чек — можно", () => {
    const res = canOpenReturn({
      sale: { status: "COMPLETED", buyerUserId: "u1" },
      viewerId: "u1",
      hasRequest: false,
      window: openWindow,
    });
    expect(res.ok).toBe(true);
  });
});

describe("разбор формы", () => {
  it("причина обязательна и берётся из реестра", () => {
    expect(parseReturnForm({ reason: "NOPE", comment: "", photos: [] })).toEqual({
      ok: false,
      reason: "reason_invalid",
    });
  });

  it("комментарий необязателен", () => {
    const res = parseReturnForm({ reason: "DEFECT", comment: "   ", photos: [] });
    expect(res.ok && res.value.comment).toBeNull();
  });

  it("слишком длинный комментарий отвергается", () => {
    const res = parseReturnForm({ reason: "DEFECT", comment: "x".repeat(2001), photos: [] });
    expect(res).toEqual({ ok: false, reason: "comment_too_long" });
  });

  it("фото читаются списком `{ url }`, мусор пропускается", () => {
    expect(parseReturnPhotos([{ url: "/a" }, 1, { url: "" }, { url: " /b " }])).toEqual([
      { url: "/a" },
      { url: "/b" },
    ]);
  });
});

describe("состояние по штампам", () => {
  const base = {
    respondBy: new Date("2026-12-05T10:00:00Z"),
    decision: null,
    decidedAt: null,
    disputeOpenedAt: null,
    disputeOutcome: null,
  } as const;

  it("ждёт продавца, пока срок не вышел", () => {
    expect(returnState(base, new Date("2026-12-03T10:00:00Z"))).toBe("waiting");
  });

  it("просрочка не закрывает заявку, а открывает спор", () => {
    const state = returnState(base, new Date("2026-12-09T10:00:00Z"));
    expect(state).toBe("overdue");
    expect(canOpenDispute(state).ok).toBe(true);
  });

  it("принятие — своё состояние", () => {
    expect(returnState({ ...base, decision: "ACCEPTED", decidedAt: new Date() }, new Date())).toBe("accepted");
  });

  it("предложение и отказ — разные состояния", () => {
    expect(returnState({ ...base, decision: "PARTIAL" }, new Date())).toBe("offered");
    expect(returnState({ ...base, decision: "REJECTED" }, new Date())).toBe("rejected");
  });

  it("исход спора старше всего прочего", () => {
    expect(
      returnState({ ...base, decision: "REJECTED", disputeOpenedAt: new Date(), disputeOutcome: "RETURNED" }, new Date()),
    ).toBe("dispute_returned");
  });
});

describe("ответ продавца", () => {
  it("передумать нельзя: отвеченную заявку не переписывают", () => {
    expect(canAnswerReturn("rejected")).toEqual({ ok: false, reason: "already_answered" });
  });

  it("в споре решает платформа, а не продавец", () => {
    expect(canAnswerReturn("dispute")).toEqual({ ok: false, reason: "in_dispute" });
  });

  it("просроченная заявка ответ всё ещё принимает", () => {
    expect(canAnswerReturn("overdue").ok).toBe(true);
  });

  it("отказ и предложение требуют слов, принятие — нет", () => {
    for (const d of DECISIONS_NEEDING_NOTE) {
      expect(parseAnswer({ decision: d, note: "  " })).toEqual({ ok: false, reason: "note_required" });
    }
    expect(parseAnswer({ decision: "ACCEPTED", note: "" }).ok).toBe(true);
  });

  it("незнакомый ответ отвергается", () => {
    expect(parseAnswer({ decision: "MAYBE", note: "words" })).toEqual({ ok: false, reason: "decision_invalid" });
  });
});

describe("спор", () => {
  it("пока продавец в сроке — спорить не о чем", () => {
    expect(canOpenDispute("waiting")).toEqual({ ok: false, reason: "nothing_to_dispute" });
  });

  it("принятый возврат спора не требует", () => {
    expect(canOpenDispute("accepted")).toEqual({ ok: false, reason: "nothing_to_dispute" });
  });

  it("отказ, молчание и предложение спор открывают", () => {
    expect(canOpenDispute("rejected").ok).toBe(true);
    expect(canOpenDispute("overdue").ok).toBe(true);
    expect(canOpenDispute("offered").ok).toBe(true);
  });

  it("дважды спор не открывается", () => {
    expect(canOpenDispute("dispute")).toEqual({ ok: false, reason: "already_disputed" });
    expect(canOpenDispute("dispute_kept")).toEqual({ ok: false, reason: "already_disputed" });
  });
});

describe("слова", () => {
  it("у каждой причины и каждого ответа есть подпись на всех языках", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const files = readdirSync("messages").filter((f) => f.endsWith(".json"));
    for (const file of files) {
      const m = JSON.parse(readFileSync(`messages/${file}`, "utf-8")) as Record<string, any>;
      const buyer = m.returns ?? {};
      const seller = m.cabinetReturns ?? {};
      for (const r of RETURN_REASONS) {
        expect(buyer.reason?.[r], `${file}: returns.reason.${r}`).toBeTruthy();
        expect(seller.reason?.[r], `${file}: cabinetReturns.reason.${r}`).toBeTruthy();
      }
      for (const d of RETURN_DECISIONS) {
        expect(seller.decision?.[d], `${file}: cabinetReturns.decision.${d}`).toBeTruthy();
      }
      for (const s of ["waiting", "overdue", "accepted", "offered", "rejected", "dispute", "dispute_returned", "dispute_kept"]) {
        expect(buyer.state?.[s], `${file}: returns.state.${s}`).toBeTruthy();
        expect(seller.state?.[s], `${file}: cabinetReturns.state.${s}`).toBeTruthy();
        expect(seller.noAnswer?.[s], `${file}: cabinetReturns.noAnswer.${s}`).toBeTruthy();
      }
    }
  });
});

describe("кадры заявки — только свои", () => {
  it("адрес чужого чека и чужая ссылка кадром не считаются", async () => {
    const { isOwnReturnPhoto, returnPhotoUrl } = await import("@/lib/returns/files");
    const mine = returnPhotoUrl("sale1", "0123456789abcdef01234567.png");
    expect(isOwnReturnPhoto("sale1", mine)).toBe(true);
    expect(isOwnReturnPhoto("sale2", mine)).toBe(false);
    expect(isOwnReturnPhoto("sale1", "https://evil.example/x.png")).toBe(false);
    expect(isOwnReturnPhoto("sale1", "/api/return-photo/sale1/../../etc/passwd")).toBe(false);
  });
});

describe("вести", () => {
  it("у каждого повода есть тема и текст на всех языках", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const kinds = ["requested", "disputed"];
    for (const file of readdirSync("messages").filter((f) => f.endsWith(".json"))) {
      const m = JSON.parse(readFileSync(`messages/${file}`, "utf-8")) as Record<string, any>;
      const n = m.notify?.returns ?? {};
      for (const k of kinds) {
        expect(n[k]?.subject, `${file}: notify.returns.${k}.subject`).toBeTruthy();
        expect(n[k]?.text, `${file}: notify.returns.${k}.text`).toBeTruthy();
      }
      for (const d of RETURN_DECISIONS) {
        expect(n.answer?.[d]?.subject, `${file}: notify.returns.answer.${d}.subject`).toBeTruthy();
        expect(n.answer?.[d]?.text, `${file}: notify.returns.answer.${d}.text`).toBeTruthy();
      }
      for (const o of ["returned", "kept"]) {
        expect(n.dispute?.[o]?.subject, `${file}: notify.returns.dispute.${o}.subject`).toBeTruthy();
        expect(n.dispute?.[o]?.text, `${file}: notify.returns.dispute.${o}.text`).toBeTruthy();
      }
    }
  });
});

describe("граница: отмена чека — одна дверь", () => {
  it("её зовут касса, ответ продавца и решение спора, и больше никто", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const path = await import("node:path");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) files.push(full);
      }
    };
    walk("src");
    const callers = files.filter((f) => /cancelSaleCore\s*\(/.test(readFileSync(f, "utf-8")));
    expect(new Set(callers)).toEqual(
      new Set([
        "src/lib/sales/cancel.ts",
        "src/app/actions/sales.ts",
        "src/app/actions/returns.ts",
        "src/lib/returns/settle.ts",
      ]),
    );
    // Своей копии последствий отмены (встречный приход, отзыв доступа к курсу) быть не
    // должно: у них один автор (правило BI).
    const reverse = files.filter(
      (f) =>
        f !== "src/lib/sales/cancel.ts" &&
        /revokeCourseAccessForSaleTx/.test(readFileSync(f, "utf-8")) &&
        /reverseOfId/.test(readFileSync(f, "utf-8")),
    );
    expect(reverse).toEqual([]);
  });
});
