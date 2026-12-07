import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  CLAIM_STATEMENT_MAX,
  coveredMediaPath,
  insertAt,
  parseClaimInput,
  rightsConfirmed,
  withoutPath,
} from "@/lib/media/rights";
import { mediaFilePath } from "@/lib/media/quarantine";
import { CHECKLISTS } from "@/lib/cases/checklists";
import { SLA_BUSINESS_DAYS } from "@/lib/cases/sla";
import { SUBJECT_QUEUES } from "@/lib/authz/map";
import { queueOfSubject } from "@/lib/cases/queues";

const GOOD = "/uploads/products/cmp1/0123456789abcdef0123456789abcdef.jpg";

describe("адрес материала", () => {
  it("принимает путь и полный адрес нашего сайта", () => {
    expect(coveredMediaPath(GOOD)).toBe(GOOD);
    expect(coveredMediaPath(` https://trientes.org${GOOD} `)).toBe(GOOD);
    expect(coveredMediaPath(`https://www.trientes.org${GOOD}?x=1`)).toBe(GOOD);
  });

  it("подпись ссылки урока отбрасывается — материал это файл, а не ссылка", () => {
    expect(coveredMediaPath("/course-media/cl-0123456789abcdef01234567.mp4?md5=zz&e=1")).toBe(
      "/course-media/cl-0123456789abcdef01234567.mp4",
    );
  });

  it("чужой хост в логине адреса не делает его нашим (правило CP)", () => {
    expect(coveredMediaPath(`https://trientes.org@evil.example${GOOD}`)).toBeNull();
    expect(coveredMediaPath(`https://evil.example${GOOD}`)).toBeNull();
  });

  it("не наши корни и не медиа не принимаются", () => {
    expect(coveredMediaPath("/uploads/avatars/abc.png")).toBeNull();
    expect(coveredMediaPath("/uploads/products/cmp1/mark.svg")).toBeNull();
    expect(coveredMediaPath("/uploads/products/cmp1/noext")).toBeNull();
    expect(coveredMediaPath("/uploads/products/../../etc/passwd")).toBeNull();
    expect(coveredMediaPath("/uploads/products/%2e%2e/x.jpg")).toBeNull();
    expect(coveredMediaPath(42)).toBeNull();
    expect(coveredMediaPath("")).toBeNull();
  });
});

describe("разбор жалобы", () => {
  const base = {
    path: GOOD,
    name: "Anna Fotografova",
    email: " Anna@Example.COM ",
    basis: "OWN_PHOTO",
    statement: "Снимок мой, опубликован у меня в блоге 3 марта 2026 года.",
    signature: "Anna Fotografova",
    declaration: true,
  };

  it("принимает заявление целиком и приводит адрес почты", () => {
    const res = parseClaimInput(base);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.claimantEmail).toBe("anna@example.com");
    expect(res.value.basis).toBe("OWN_PHOTO");
    expect(res.value.claimantOrg).toBeNull();
  });

  it("каждое недостающее заявление отвергается своим кодом", () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ ...base, path: "/uploads/avatars/x.png" }, "path_unknown"],
      [{ ...base, name: "A" }, "name_required"],
      [{ ...base, email: "not-an-email" }, "email_invalid"],
      [{ ...base, basis: "MINE" }, "basis_invalid"],
      [{ ...base, statement: "моё" }, "statement_required"],
      [{ ...base, statement: "x".repeat(CLAIM_STATEMENT_MAX + 1) }, "statement_too_long"],
      [{ ...base, signature: "" }, "signature_required"],
      [{ ...base, declaration: false }, "declaration_required"],
    ];
    for (const [input, reason] of cases) {
      const res = parseClaimInput(input);
      expect(res.ok, reason).toBe(false);
      if (!res.ok) expect(res.reason).toBe(reason);
    }
  });

  it("согласие на права — только явный флаг", () => {
    expect(rightsConfirmed("1")).toBe(true);
    expect(rightsConfirmed(true)).toBe(true);
    expect(rightsConfirmed("on")).toBe(true);
    expect(rightsConfirmed("0")).toBe(false);
    expect(rightsConfirmed(undefined)).toBe(false);
  });
});

describe("снятие и возврат кадра", () => {
  const rows = [{ url: "a.jpg" }, { url: GOOD, label: "второй" }, { url: "c.jpg" }];

  it("убирает все вхождения и запоминает место", () => {
    const { kept, removed } = withoutPath(rows, GOOD);
    expect(kept.map((r) => r.url)).toEqual(["a.jpg", "c.jpg"]);
    expect(removed).toEqual([{ index: 1, entry: { url: GOOD, label: "второй" } }]);
  });

  it("возврат ставит кадр на его место, а при изменившемся списке — в конец", () => {
    const { kept, removed } = withoutPath(rows, GOOD);
    expect(insertAt(kept, removed[0].index, removed[0].entry).map((r) => r.url)).toEqual([
      "a.jpg",
      GOOD,
      "c.jpg",
    ]);
    expect(insertAt([{ url: "a.jpg" }], 7, removed[0].entry).map((r) => r.url)).toEqual(["a.jpg", GOOD]);
  });

  it("не список и пустое значение читаются как пусто", () => {
    expect(withoutPath(null, GOOD)).toEqual({ kept: [], removed: [] });
  });
});

describe("файл на диске", () => {
  it("путь выдачи ведёт в свой корень и только в него", () => {
    const file = mediaFilePath(GOOD);
    expect(file).not.toBeNull();
    expect(file).toContain("cmp1");
    expect(mediaFilePath("/uploads/products/../x.jpg")).toBeNull();
    expect(mediaFilePath("/uploads/avatars/x.png")).toBeNull();
    expect(mediaFilePath("/course-media/cl-0123456789abcdef01234567.mp4")).not.toBeNull();
  });
});

describe("очередь и лист проверок жалобы", () => {
  it("своя очередь, свой срок и своё право", () => {
    expect(queueOfSubject("MEDIA_CLAIM")?.key).toBe("mediaClaims");
    expect(SLA_BUSINESS_DAYS.MEDIA_CLAIM).toBe(3);
    expect(SUBJECT_QUEUES.MEDIA_CLAIM).toEqual(["mediaClaims"]);
  });

  it("у каждого пункта листа есть подпись", () => {
    const labels = (en as unknown as { admin: { case: { checks: Record<string, string> } } }).admin
      .case.checks;
    const missing = CHECKLISTS.MEDIA_CLAIM.filter((c) => !labels[c.key]);
    expect(missing).toEqual([]);
  });

  it("обязательным остаётся довод о правах, а ответ автора — нет", () => {
    const required = CHECKLISTS.MEDIA_CLAIM.filter((c) => c.required).map((c) => c.key);
    expect(required).toContain("rightsEvidence");
    expect(required).not.toContain("uploaderAnswered");
  });
});
