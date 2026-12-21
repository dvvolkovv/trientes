import { describe, expect, it } from "vitest";
import {
  HOMEWORK_BODY_CHARS,
  HOMEWORK_DAILY_PER_SLOT,
  doneCount,
  homeworkFileUrl,
  homeworkQuotaLeft,
  homeworkTargetAllowed,
  homeworkView,
  isSafeHomeworkFileName,
  parseHomework,
  parseHomeworkPhotos,
} from "@/lib/classes/homework";
import { breakNumberedList } from "@/lib/voice/polish";
import en from "../messages/en.json";
import ru from "../messages/ru.json";

/**
 * Домашнее задание после занятия (слайс HS). Проверяются решения, а не оформление:
 * текст обязателен, ссылка только своим полем, потолок считается до работы, не пришедший
 * задание получает, а отменённая запись — нет.
 */
describe("разбор задания", () => {
  it("текст обязателен: фотография без слов поручением не является", () => {
    expect(parseHomework({ body: "   " })).toEqual({ ok: false, reason: "body_required" });
  });

  it("слишком длинный текст отвергается", () => {
    const long = "а".repeat(HOMEWORK_BODY_CHARS + 1);
    expect(parseHomework({ body: long })).toEqual({ ok: false, reason: "body_too_long" });
  });

  it("ссылка в тексте отвергается вслух: за нажимаемую ссылку в нашей вести отвечаем мы", () => {
    expect(parseHomework({ body: "смотри https://example.org/video" })).toEqual({
      ok: false,
      reason: "link_in_body",
    });
  });

  it("ссылка материала принимается своим полем и только https", () => {
    const ok = parseHomework({ body: "повторите дыхание", linkUrl: "https://example.org/v" });
    expect(ok).toEqual({ ok: true, value: { body: "повторите дыхание", linkUrl: "https://example.org/v" } });
    expect(parseHomework({ body: "x", linkUrl: "http://example.org" })).toEqual({
      ok: false,
      reason: "link_invalid",
    });
    expect(parseHomework({ body: "x", linkUrl: "не адрес" })).toEqual({ ok: false, reason: "link_invalid" });
  });

  it("адрес с логином читается парсером, а не регуляркой (правило CP)", () => {
    const res = parseHomework({ body: "x", linkUrl: "https://trientes.org@evil.example/v" });
    expect(res.ok).toBe(true);
    // Хост тут чужой, и это видно: мы не утверждаем, что ссылка наша, — мы её не наша и
    // не прячем. Важно лишь, что разбор идёт через `URL`, а не по началу строки.
    if (res.ok) expect(new URL(res.value.linkUrl ?? "").hostname).toBe("evil.example");
  });

  it("пустая ссылка — это отсутствие ссылки, а не отказ", () => {
    expect(parseHomework({ body: "x", linkUrl: "  " })).toEqual({ ok: true, value: { body: "x", linkUrl: null } });
  });
});

describe("потолок и получатели", () => {
  it("три задания в сутки на занятие, и остаток считается до работы", () => {
    expect(homeworkQuotaLeft(0)).toBe(HOMEWORK_DAILY_PER_SLOT);
    expect(homeworkQuotaLeft(HOMEWORK_DAILY_PER_SLOT)).toBe(0);
    expect(homeworkQuotaLeft(HOMEWORK_DAILY_PER_SLOT + 5)).toBe(0);
  });

  it("не пришедший задание получает, отменённая запись — нет", () => {
    expect(homeworkTargetAllowed({ status: "ATTENDED" })).toBe(true);
    expect(homeworkTargetAllowed({ status: "BOOKED" })).toBe(true);
    // Это сознательное отличие от похвалы HQ: та утверждает факт, а задание — поручение.
    expect(homeworkTargetAllowed({ status: "NO_SHOW" })).toBe(true);
    expect(homeworkTargetAllowed({ status: "CANCELLED" })).toBe(false);
  });
});

describe("файлы и показ", () => {
  it("имя придумываем мы: 24 hex плюс расширение", () => {
    expect(isSafeHomeworkFileName("0123456789abcdef01234567.jpg")).toBe(true);
    expect(isSafeHomeworkFileName("../../etc/passwd")).toBe(false);
    expect(isSafeHomeworkFileName("0123456789abcdef01234567.svg")).toBe(false);
    expect(isSafeHomeworkFileName("0123456789abcdef01234567.mp4")).toBe(false);
  });

  it("мусор в колонке отбрасывается, а не ломает показ", () => {
    const photos = parseHomeworkPhotos([
      { name: "0123456789abcdef01234567.png", filename: "a<b>.png", size: 10, mime: "image/png" },
      { name: "плохое", mime: "image/png" },
      { name: "0123456789abcdef01234568.png", mime: "video/mp4" },
      "строка",
    ]);
    expect(photos).toHaveLength(1);
    expect(photos[0]?.filename).toBe("ab.png");
  });

  it("адрес фото ведёт в свой маршрут с проверкой, а не в /uploads/", () => {
    expect(homeworkFileUrl("hw_1", "0123456789abcdef01234567.jpg")).toBe(
      "/api/class-homework-file/hw_1/0123456789abcdef01234567.jpg",
    );
  });

  it("вид задания собирается один раз на обе стороны", () => {
    const view = homeworkView({
      id: "hw_1",
      body: "дыхание",
      linkUrl: null,
      attachments: [{ name: "0123456789abcdef01234567.jpg", filename: "p.jpg", size: 1, mime: "image/jpeg" }],
      toGroup: true,
      createdAt: new Date("2026-12-21T06:00:00.000Z"),
    });
    expect(view.photos[0]?.url).toContain("/api/class-homework-file/hw_1/");
    expect(view.toGroup).toBe(true);
  });

  it("счёт сделанных не считает неотмеченные", () => {
    expect(doneCount([{ doneAt: new Date() }, { doneAt: null }, { doneAt: new Date() }])).toBe(2);
  });
});

describe("слова", () => {
  const codes = [
    "unauth",
    "forbidden",
    "not_found",
    "empty",
    "too_many",
    "too_many_today",
    "body_required",
    "body_too_long",
    "link_invalid",
    "link_in_body",
    "too_large",
    "bad_type",
    "bad_form",
    "failed",
  ];

  it("у каждого кода отказа есть слова в обоих языках", () => {
    for (const code of codes) {
      expect((en.cabinetClasses.homework.err as Record<string, string>)[code], `en: ${code}`).toBeTruthy();
      expect((ru.cabinetClasses.homework.err as Record<string, string>)[code], `ru: ${code}`).toBeTruthy();
    }
  });

  it("лишних слов отказа нет: исчезнувший код не должен оставлять строку", () => {
    expect(Object.keys(en.cabinetClasses.homework.err).sort()).toEqual([...codes].sort());
  });
});

describe("ИИ раскладывает задание на шаги (ТЗ)", () => {
  it("нумерованный список одной строкой разбивается по номерам", () => {
    expect(breakNumberedList("1. Дыхание. 2. Две стойки. 3. Шавасана.")).toBe(
      "1. Дыхание.\n2. Две стойки.\n3. Шавасана.",
    );
  });

  it("одинокий номер списком не считается: это обычная фраза", () => {
    expect(breakNumberedList("Повторите дыхание 1. раз в день")).toBe("Повторите дыхание 1. раз в день");
  });

  it("уже разбитый текст не трогаем: у оформления один автор", () => {
    expect(breakNumberedList("строка\n1. a 2. b")).toBe("строка\n1. a 2. b");
  });
});
