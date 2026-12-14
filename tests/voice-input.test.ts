import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { parsePolished } from "../src/lib/voice/polish";
import { parseTranscript } from "../src/lib/voice/transcribe";
import { appendVoiceBlock } from "../src/lib/voice/insert";
import { VOICE_POLISH_CHARS } from "../src/lib/voice/rules";

/**
 * Голосовой ввод с ИИ-правкой (слайс GJ).
 *
 * Тестом накрыты охранники: это вся защита от того, что модель припишет человеку
 * слова, которых он не говорил, — проверять её живым вызовом платной службы нельзя.
 */

describe("parsePolished", () => {
  const original = "ну в общем короче я посмотрел щит там автоматы старые надо менять";

  it("принимает правленый текст", () => {
    const res = parsePolished('{"text":"Я посмотрел щит: автоматы старые, надо менять."}', original);
    expect(res).toEqual({ ok: true, text: "Я посмотрел щит: автоматы старые, надо менять." });
  });

  it("принимает ответ в ограждении markdown", () => {
    const res = parsePolished('```json\n{"text":"Коротко и ясно."}\n```', original);
    expect(res.ok && res.text).toBe("Коротко и ясно.");
  });

  it("отвергает не-JSON и чужую форму", () => {
    expect(parsePolished("Я посмотрел щит.", original).ok).toBe(false);
    expect(parsePolished('{"answer":"..."}', original).ok).toBe(false);
    expect(parsePolished('{"text":123}', original).ok).toBe(false);
  });

  it("отвергает пустой ответ", () => {
    expect(parsePolished('{"text":"   "}', original).ok).toBe(false);
  });

  it("отвергает ответ, выросший в полтора раза: модель начала сочинять", () => {
    const grown = `${original} ${original}`;
    expect(parsePolished(JSON.stringify({ text: grown }), original).ok).toBe(false);
  });

  it("прощает рост на короткой фразе, где одна запятая — уже рост", () => {
    const res = parsePolished('{"text":"Да, буду к шести."}', "да буду к шести");
    expect(res.ok).toBe(true);
  });

  it("отвергает появившуюся ссылку, но не ту, что была в речи", () => {
    expect(parsePolished('{"text":"Смотрите на example.org/price."}', original).ok).toBe(false);
    const dictated = "зайди на example.org там всё есть";
    expect(parsePolished('{"text":"Зайди на example.org — там всё есть."}', dictated).ok).toBe(true);
  });

  it("отвергает ответ длиннее предела поля", () => {
    const long = "а".repeat(VOICE_POLISH_CHARS + 10);
    expect(parsePolished(JSON.stringify({ text: long }), long).ok).toBe(false);
  });

  it("чистит управляющие знаки и сохраняет абзацы", () => {
    const res = parsePolished(JSON.stringify({ text: "Первое.\n\nВторое." }), "первое второе");
    expect(res.ok && res.text).toBe("Первое.\n\nВторое.");
  });
});

describe("parseTranscript", () => {
  it("берёт текст, язык и длительность", () => {
    const res = parseTranscript({ text: "  Привет,  как дела? ", language: "russian", duration: 3.2 });
    expect(res).toEqual({ ok: true, text: "Привет, как дела?", language: "russian", seconds: 3.2 });
  });

  it("слишком короткую запись считает тишиной, а не словами", () => {
    // На тишине служба иногда «узнаёт» дежурную фразу; своего списка таких фраз мы
    // не держим и отсекаем по длительности (разбор DQ).
    expect(parseTranscript({ text: "Продолжение следует...", duration: 0.2 }).ok).toBe(false);
  });

  it("пустой текст — тишина", () => {
    expect(parseTranscript({ text: "   ", duration: 5 })).toEqual({ ok: false, reason: "empty" });
  });

  it("чужую форму ответа не принимает", () => {
    expect(parseTranscript(null).ok).toBe(false);
    expect(parseTranscript({ transcript: "привет" }).ok).toBe(false);
  });

  it("длительность и язык необязательны", () => {
    const res = parseTranscript({ text: "Привет" });
    expect(res).toEqual({ ok: true, text: "Привет", language: null, seconds: null });
  });
});

describe("appendVoiceBlock", () => {
  it("в пустое поле кладёт как есть", () => {
    expect(appendVoiceBlock("", "Привет.")).toBe("Привет.");
  });

  it("после законченной фразы пишет с новой строки, иначе через пробел", () => {
    expect(appendVoiceBlock("Привет.", "Буду к шести.")).toBe("Привет.\nБуду к шести.");
    expect(appendVoiceBlock("привет", "буду к шести")).toBe("привет буду к шести");
  });

  it("сохраняет абзацы внутри куска", () => {
    expect(appendVoiceBlock("", "Первое.\n\nВторое.")).toBe("Первое.\n\nВторое.");
  });

  it("пустой кусок поля не трогает", () => {
    expect(appendVoiceBlock("Привет.", "   ")).toBe("Привет.");
  });
});

describe("слова", () => {
  const voice = (en as Record<string, Record<string, unknown>>).voiceInput;

  it("у каждого повода отказа есть строка", () => {
    const codes = [
      "unauth",
      "not_configured",
      "empty",
      "too_large",
      "too_long",
      "bad_type",
      "daily_limit",
      "upstream",
      "timeout",
      "unreadable",
      // Эти два компонент ставит сам: отказ микрофона и сорванный запрос.
      "no_mic",
      "failed",
    ];
    const errors = voice.err as Record<string, string>;
    for (const code of codes) expect(typeof errors[code], code).toBe("string");
  });

  it("у каждого шага есть подпись и подписи не повторяются", () => {
    const steps = ["open", "record", "stop", "polish", "insertRaw", "insert", "again", "close"];
    const seen = new Set<string>();
    for (const key of steps) {
      const label = voice[key];
      expect(typeof label, key).toBe("string");
      // Две кнопки с одним словом — неоднозначное нажатие и для человека, и для e2e
      // (правило AI).
      expect(seen.has(String(label)), key).toBe(false);
      seen.add(String(label));
    }
  });
});
