import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  FINDING_FIELDS,
  absolutePhotoUrls,
  aiCheckHash,
  blocksPublication,
  callsModerator,
  parseFindings,
  readStoredFindings,
  runProductAiCheck,
  subjectAsText,
  verdictFromFindings,
  type AiCheckSubject,
} from "@/lib/products/ai-check";

/**
 * ИИ-проверка паспорта (слайс DQ). Тест держит три границы: разбор чужого ответа,
 * отпечаток входа (на нём стоит правило «платим только за изменившееся») и слова —
 * код без слов выходит на экран кодом (болезнь BF).
 */

const SUBJECT: AiCheckSubject = {
  name: "Хатха-йога, 60 минут",
  kind: "CLASS",
  category: "sport",
  description: "Занятие для начинающих.",
  attributes: [{ key: "duration", value: "60", unit: "min" }],
  photoUrls: ["/uploads/products/c1/a1.jpg"],
  language: "ru",
};

describe("исход по замечаниям", () => {
  it("запрет старше «нужен человек», тот старше замечания", () => {
    expect(verdictFromFindings([])).toBe("PASS");
    expect(verdictFromFindings([{ field: "name", severity: "note", message: "x" }])).toBe("PASS");
    expect(
      verdictFromFindings([
        { field: "name", severity: "note", message: "x" },
        { field: "description", severity: "review", message: "y" },
      ]),
    ).toBe("REVIEW");
    expect(
      verdictFromFindings([
        { field: "description", severity: "review", message: "y" },
        { field: "general", severity: "block", message: "z" },
      ]),
    ).toBe("BLOCK");
  });

  it("публикацию держит только запрет, модератора зовут «нужен человек» и «не проверено»", () => {
    expect(blocksPublication("BLOCK")).toBe(true);
    expect(blocksPublication("REVIEW")).toBe(false);
    expect(blocksPublication("UNCHECKED")).toBe(false);
    expect(callsModerator("REVIEW")).toBe(true);
    expect(callsModerator("UNCHECKED")).toBe(true);
    expect(callsModerator("PASS")).toBe(false);
  });
});

describe("разбор ответа модели", () => {
  it("незнакомое поле читается как «паспорт целиком», а не теряется", () => {
    const r = parseFindings('{"findings":[{"field":"price","severity":"note","message":"дорого"}]}');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.findings[0].field).toBe("general");
  });

  it("строка без годной важности или без слов выбрасывается", () => {
    const r = parseFindings(
      '{"findings":[{"field":"name","severity":"fatal","message":"a"},{"field":"name","severity":"note","message":"  "},{"field":"name","severity":"note","message":"b"}]}',
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.findings).toHaveLength(1);
  });

  it("пустой список — законный ответ, отсутствие списка — нет", () => {
    expect(parseFindings('{"findings":[]}')).toEqual({ ok: true, findings: [] });
    expect(parseFindings('{"ok":true}').ok).toBe(false);
    expect(parseFindings("не json").ok).toBe(false);
  });

  it("markdown-обёртка снимается, замечаний не больше восьми", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ field: "name", severity: "note", message: `m${i}` }));
    const r = parseFindings("```json\n" + JSON.stringify({ findings: many }) + "\n```");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.findings).toHaveLength(8);
  });

  it("мусор в записанном JSONB читается как «замечаний нет»", () => {
    expect(readStoredFindings(null)).toEqual([]);
    expect(readStoredFindings("[]")).toEqual([]);
    expect(readStoredFindings([{ nope: 1 }])).toEqual([]);
    expect(readStoredFindings([{ field: "photos", severity: "block", message: "" }])).toHaveLength(1);
  });
});

describe("отпечаток входа", () => {
  it("тот же вход — тот же отпечаток", () => {
    expect(aiCheckHash(SUBJECT, "ru")).toBe(aiCheckHash({ ...SUBJECT }, "ru"));
  });

  it("правка любого проверяемого поля меняет отпечаток", () => {
    const base = aiCheckHash(SUBJECT, "ru");
    expect(aiCheckHash({ ...SUBJECT, description: "Другое" }, "ru")).not.toBe(base);
    expect(aiCheckHash({ ...SUBJECT, category: "food" }, "ru")).not.toBe(base);
    expect(aiCheckHash({ ...SUBJECT, attributes: [{ key: "duration", value: "90" }] }, "ru")).not.toBe(base);
    expect(aiCheckHash({ ...SUBJECT, photoUrls: [] }, "ru")).not.toBe(base);
  });

  it("смена языка замечаний меняет отпечаток: прежние слова не на том языке", () => {
    expect(aiCheckHash(SUBJECT, "en")).not.toBe(aiCheckHash(SUBJECT, "ru"));
  });
});

describe("что уходит наружу", () => {
  it("кадры — только свои и абсолютным адресом", () => {
    expect(
      absolutePhotoUrls(["/uploads/products/c1/a.jpg", "https://evil.example/x.jpg", "/etc/passwd"], "https://trientes.org"),
    ).toEqual(["https://trientes.org/uploads/products/c1/a.jpg"]);
  });

  it("в текст идут все проверяемые поля и характеристики", () => {
    const text = subjectAsText(SUBJECT);
    expect(text).toContain("Хатха-йога");
    expect(text).toContain("CLASS");
    expect(text).toContain("duration = 60 min");
  });
});

describe("вызовы служб", () => {
  const origin = "https://trientes.org";

  it("без ключа проверки нет, и это «не проверено», а не отказ", async () => {
    const key = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const r = await runProductAiCheck({ subject: SUBJECT, locale: "ru", origin });
      expect(r.verdict).toBe("UNCHECKED");
      expect(r.note).toBe("not_configured");
    } finally {
      if (key) process.env.OPENAI_API_KEY = key;
    }
  });

  it("служба модерации отвергла — платную модель не спрашиваем вовсе", async () => {
    const key = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "test-key";
    const urls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ results: [{ flagged: true, categories: { violence: true } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    try {
      const r = await runProductAiCheck({ subject: SUBJECT, locale: "ru", origin, fetchImpl });
      expect(r.verdict).toBe("BLOCK");
      expect(urls.every((u) => u.includes("/moderations"))).toBe(true);
      expect(urls.some((u) => u.includes("/chat/completions"))).toBe(false);
    } finally {
      if (key) process.env.OPENAI_API_KEY = key;
      else delete process.env.OPENAI_API_KEY;
    }
  });

  it("молчание модели — «не проверено» с причиной, а не выдуманный исход", async () => {
    const key = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "test-key";
    const fetchImpl = (async (url: string | URL | Request) => {
      if (String(url).includes("/moderations")) {
        return new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }), { status: 200 });
      }
      return new Response("rate limited", { status: 429 });
    }) as unknown as typeof fetch;
    try {
      const r = await runProductAiCheck({ subject: SUBJECT, locale: "ru", origin, fetchImpl });
      expect(r.verdict).toBe("UNCHECKED");
      expect(r.note).toBe("http 429");
    } finally {
      if (key) process.env.OPENAI_API_KEY = key;
      else delete process.env.OPENAI_API_KEY;
    }
  });

  it("негодный кадр проверку текста не роняет: переспрашиваем без кадров", async () => {
    // Живой прогон DQ: служба ответила `image_parse_error` 400 на негодную картинку, и
    // из-за неё не проверялся текст вовсе.
    const key = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "test-key";
    const bodies: string[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("/moderations")) {
        return new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }), { status: 200 });
      }
      const body = String(init?.body ?? "");
      bodies.push(body);
      if (body.includes("image_url")) {
        return new Response(JSON.stringify({ error: { code: "image_parse_error" } }), { status: 400 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ findings: [{ field: "name", severity: "note", message: "ок" }] }) } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    try {
      const r = await runProductAiCheck({ subject: SUBJECT, locale: "ru", origin, fetchImpl });
      expect(r.verdict).toBe("PASS");
      expect(r.note).toBe("photo_unreadable");
      expect(bodies).toHaveLength(2);
      expect(bodies[1].includes("image_url")).toBe(false);
    } finally {
      if (key) process.env.OPENAI_API_KEY = key;
      else delete process.env.OPENAI_API_KEY;
    }
  });

  it("замечания модели становятся исходом", async () => {
    const key = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "test-key";
    const fetchImpl = (async (url: string | URL | Request) => {
      if (String(url).includes("/moderations")) {
        return new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  findings: [{ field: "attributes", severity: "review", message: "В описании 60 минут, в характеристиках 90" }],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    try {
      const r = await runProductAiCheck({ subject: SUBJECT, locale: "ru", origin, fetchImpl });
      expect(r.verdict).toBe("REVIEW");
      expect(r.findings[0].field).toBe("attributes");
    } finally {
      if (key) process.env.OPENAI_API_KEY = key;
      else delete process.env.OPENAI_API_KEY;
    }
  });
});

describe("кэш", () => {
  it("«не проверено» ответом не считается", async () => {
    // Живой прогон DQ: записанный `UNCHECKED` отдавался из кэша, и «Проверить снова» на
    // неизменённых полях не спрашивало службу вовсе.
    const { cacheUsable } = await import("@/lib/products/ai-check");
    expect(cacheUsable("PASS")).toBe(true);
    expect(cacheUsable("REVIEW")).toBe(true);
    expect(cacheUsable("BLOCK")).toBe(true);
    expect(cacheUsable("UNCHECKED")).toBe(false);
  });
});

describe("слова", () => {
  const msg = en as unknown as Record<string, Record<string, Record<string, string>>>;

  it("у каждого поля замечания есть название", () => {
    const labels = msg.products.aiField as Record<string, string>;
    for (const f of FINDING_FIELDS) expect(labels[f], f).toBeTruthy();
  });

  it("у каждого исхода есть слова и продавцу, и модератору", () => {
    const seller = (msg.cabinetProducts.ai as unknown as { verdict: Record<string, string> }).verdict;
    const moderator = (msg.products.aiModerator as unknown as { verdict: Record<string, string> }).verdict;
    for (const v of ["PASS", "REVIEW", "BLOCK", "UNCHECKED"]) {
      expect(seller[v], v).toBeTruthy();
      expect(moderator[v], v).toBeTruthy();
    }
  });

  it("погасшая кнопка подписи объясняет себя", () => {
    const blocked = (msg.cabinetProducts.publish as unknown as { blocked: Record<string, string> }).blocked;
    for (const k of ["noRight", "incomplete", "consent", "ai"]) expect(blocked[k], k).toBeTruthy();
  });
});
