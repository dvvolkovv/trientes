import { describe, expect, it, vi } from "vitest";
import {
  IMAGE_CHAIN_MAX,
  IMAGE_ISSUES_MAX,
  IMAGE_PER_DAY,
  IMAGE_PRICE_USD,
  IMAGE_TEXT_PRICE_USD,
  chainDepthOk,
  isOwnCompanyPhoto,
  jobStuck,
  parseInstruction,
  parsePlan,
  parseVerify,
  priceOf,
  promptInEnglish,
} from "@/lib/products/image-rules";

/**
 * Граница слайса GL. Здесь вся защита: что мы берём источником, что принимаем от чужой
 * модели и во что это обходится. Платный вызов такое не проверяет — он только тратит
 * деньги, поэтому правила чистые и накрыты тестом (приём DQ и GJ).
 */
const C = "cmx0ivjni0001wj1lafk7lyr7";
const HEX = "0123456789abcdef0123456789abcdef";

describe("источник — только своё фото", () => {
  it("принимает свой кадр во всех трёх расширениях", () => {
    for (const ext of ["png", "jpg", "webp"]) {
      expect(isOwnCompanyPhoto(`/uploads/products/${C}/${HEX}.${ext}`, C)).toBe(true);
    }
  });

  it("отвергает чужое предприятие", () => {
    expect(isOwnCompanyPhoto(`/uploads/products/other-company/${HEX}.png`, C)).toBe(false);
  });

  it("отвергает имя не из 32 hex, выход из каталога и исполняемую разметку", () => {
    expect(isOwnCompanyPhoto(`/uploads/products/${C}/short.png`, C)).toBe(false);
    expect(isOwnCompanyPhoto(`/uploads/products/${C}/${HEX.toUpperCase()}.png`, C)).toBe(false);
    expect(isOwnCompanyPhoto(`/uploads/products/${C}/../${HEX}.png`, C)).toBe(false);
    expect(isOwnCompanyPhoto(`/uploads/products/${C}/${HEX}.svg`, C)).toBe(false);
    expect(isOwnCompanyPhoto(`/uploads/ads/${C}/${HEX}.png`, C)).toBe(false);
  });

  it("отвергает чужой хост и не-строку", () => {
    expect(isOwnCompanyPhoto(`https://evil.example/uploads/products/${C}/${HEX}.png`, C)).toBe(false);
    expect(isOwnCompanyPhoto(null, C)).toBe(false);
  });
});

describe("цепочка правок", () => {
  it("пятый шаг законен, шестого нет", () => {
    expect(chainDepthOk(0)).toBe(true);
    expect(chainDepthOk(IMAGE_CHAIN_MAX - 1)).toBe(true);
    expect(chainDepthOk(IMAGE_CHAIN_MAX)).toBe(false);
  });
});

describe("цена", () => {
  it("резерв считает все три шага, а отказ — только разбор", () => {
    expect(priceOf("reserve")).toBeCloseTo(IMAGE_PRICE_USD + IMAGE_TEXT_PRICE_USD * 2, 6);
    expect(priceOf("refused")).toBeCloseTo(IMAGE_TEXT_PRICE_USD, 6);
    expect(priceOf("generate")).toBeCloseTo(IMAGE_PRICE_USD + IMAGE_TEXT_PRICE_USD, 6);
    expect(priceOf("edit")).toBeCloseTo(IMAGE_PRICE_USD + IMAGE_TEXT_PRICE_USD * 2, 6);
  });

  it("суточный потолок — десять кадров", () => {
    expect(IMAGE_PER_DAY).toBe(10);
  });
});

describe("повисшее задание", () => {
  it("свежее — работает, старое — сорвалось", () => {
    const now = Date.now();
    expect(jobStuck("RUNNING", new Date(now - 60_000), now)).toBe(false);
    expect(jobStuck("RUNNING", new Date(now - 30 * 60_000), now)).toBe(true);
    expect(jobStuck("PENDING", new Date(now - 30 * 60_000), now)).toBe(true);
    // Ждёт человека — часы ему не судьи: подтверждение он даст, когда прочтёт.
    expect(jobStuck("NEEDS_CONFIRM", new Date(now - 30 * 60_000), now)).toBe(false);
    expect(jobStuck("DONE", new Date(now - 30 * 60_000), now)).toBe(false);
  });
});

describe("задание человека", () => {
  it("пустое не принимается, длинное обрезается молча не бывает", () => {
    expect(parseInstruction("   ")).toBeNull();
    expect(parseInstruction("убери фон")).toBe("убери фон");
    expect(parseInstruction("x".repeat(5000))).toBeNull();
  });
});

describe("разбор ответа шага «разобрать задание»", () => {
  it("читает годный ответ", () => {
    const r = parsePlan(
      JSON.stringify({ action: "edit", prompt: "Remove the background", changesProduct: false, note: "" }),
    );
    expect(r).toEqual({
      ok: true,
      value: { action: "edit", prompt: "Remove the background", changesProduct: false, note: null },
    });
  });

  it("читает ответ в заборе из обратных кавычек", () => {
    const r = parsePlan('```json\n{"action":"generate","prompt":"A cup of tea on a table"}\n```');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.action).toBe("generate");
  });

  it("принимает отказ модели с причиной и без промпта", () => {
    const r = parsePlan(JSON.stringify({ action: "refuse", note: "просят подделать сертификат" }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.action).toBe("refuse");
      expect(r.value.note).toContain("сертификат");
    }
  });

  it("отвергает мусор, чужое действие и пустой промпт", () => {
    expect(parsePlan("не json").ok).toBe(false);
    expect(parsePlan(JSON.stringify({ action: "delete", prompt: "x" })).ok).toBe(false);
    expect(parsePlan(JSON.stringify({ action: "edit", prompt: "   " })).ok).toBe(false);
  });

  it("промпт целиком по-русски отвергает: модель рисует по-английски", () => {
    expect(parsePlan(JSON.stringify({ action: "edit", prompt: "убери фон у банки" })).ok).toBe(false);
  });

  // Живой прогон 15.12.2026: годный английский промпт с надписью для упаковки
  // по-русски отвергался как нечитаемый, и человек читал «переформулируйте задание»
  // там, где модель ответила верно.
  it("чужую надпись внутри английского промпта принимает", () => {
    const r = parsePlan(
      JSON.stringify({
        action: "edit",
        prompt: "Add a white paper label with the text 'Клубничное варенье' on the jar.",
        changesProduct: true,
      }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.changesProduct).toBe(true);
  });

  it("буквы считает, а не знаки: латиницы меньше половины — отказ", () => {
    expect(promptInEnglish("Add label 'Клубничное варенье со смородиной и мятой'")).toBe(false);
    expect(promptInEnglish("Remove the background and keep the jar intact")).toBe(true);
    expect(promptInEnglish("123 456 789")).toBe(false);
  });

  it("не-булев признак правки товара читает как «нет», а не как «да»", () => {
    const r = parsePlan(JSON.stringify({ action: "edit", prompt: "Remove background", changesProduct: "yes" }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.changesProduct).toBe(false);
  });
});

describe("разбор ответа сверки", () => {
  it("читает годный ответ", () => {
    const r = parseVerify(JSON.stringify({ verdict: "changed", issues: ["цвет крышки другой"] }));
    expect(r).toEqual({ verdict: "changed", issues: ["цвет крышки другой"] });
  });

  it("незнакомый вердикт читает как «не разобрать», а не как «сошлось»", () => {
    expect(parseVerify(JSON.stringify({ verdict: "ok" })).verdict).toBe("unclear");
    expect(parseVerify("мусор").verdict).toBe("unclear");
  });

  it("список расхождений чистит и ограничивает", () => {
    const many = Array.from({ length: 20 }, (_, i) => `строка ${i}`);
    const r = parseVerify(JSON.stringify({ verdict: "changed", issues: [...many, 7, null, "  "] }));
    expect(r.issues).toHaveLength(IMAGE_ISSUES_MAX);
    expect(parseVerify(JSON.stringify({ verdict: "intact", issues: "нет" })).issues).toEqual([]);
  });
});

/**
 * Метка «ИИ» (решение владельца 6). Проверяется с подменённым доступом к базе: правило
 * в том, что флаг ставит **сервер по журналу**, и клиентский флаг не читается вовсе.
 */
describe("метка «ИИ» у кадров", () => {
  it("ставит флаг только адресам из журнала и стирает присланный клиентом", async () => {
    vi.resetModules();
    const saved = [`/uploads/products/${C}/${HEX}.png`];
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        productImageJob: {
          findMany: async ({ where }: { where: { savedUrl: { in: string[] } } }) =>
            saved.filter((u) => where.savedUrl.in.includes(u)).map((savedUrl) => ({ savedUrl })),
        },
      },
    }));
    const { markAiPhotos } = await import("@/lib/products/image-mark");

    const rows = await markAiPhotos([
      { url: saved[0] },
      // Клиент объявил чужой кадр нарисованным — флага не будет.
      { url: `/uploads/products/${C}/${"f".repeat(32)}.jpg`, ai: true },
    ]);

    expect(rows).toEqual([
      { url: saved[0], ai: true },
      { url: `/uploads/products/${C}/${"f".repeat(32)}.jpg` },
    ]);
    vi.doUnmock("@/lib/prisma");
  });
});
