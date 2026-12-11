import { describe, expect, it } from "vitest";
import {
  PRO_ATTACH_MAX_BYTES,
  PRO_ATTACH_PER_MESSAGE,
  PRO_VOICE_MAX_BYTES,
  bodyRequired,
  chatMediaExt,
  chatMediaKind,
  chatMediaLimit,
  chatMediaUrl,
  isSafeChatMediaName,
  parseProAttachments,
  parseProGeo,
  sniffChatMedia,
} from "@/lib/specialists/chat-media";
import { validateCustomerPost, validateSpecialistReply } from "@/lib/specialists/messages";

const head = (...bytes: number[]) => new Uint8Array(bytes);
const ascii = (s: string, pad = 0) =>
  new Uint8Array([...Array(pad).fill(0), ...s.split("").map((c) => c.charCodeAt(0))]);

describe("вложения переписки: имя и белый список", () => {
  it("имя придумываем мы — 24 hex и известное расширение", () => {
    expect(isSafeChatMediaName(`${"a".repeat(24)}.png`)).toBe(true);
    expect(isSafeChatMediaName(`${"a".repeat(24)}.webm`)).toBe(true);
    // Чужое имя и выход из каталога не проходят: это единственная защита склейки пути.
    expect(isSafeChatMediaName("../../etc/passwd")).toBe(false);
    expect(isSafeChatMediaName(`${"a".repeat(24)}.svg`)).toBe(false);
    expect(isSafeChatMediaName(`${"a".repeat(23)}.png`)).toBe(false);
  });

  it("svg в белом списке нет вовсе — это исполняемая разметка", () => {
    expect(chatMediaExt("image/svg+xml")).toBeNull();
    expect(chatMediaKind("image/svg+xml")).toBeNull();
  });

  it("вид вложения решает, как его показать", () => {
    expect(chatMediaKind("image/jpeg")).toBe("photo");
    expect(chatMediaKind("application/pdf")).toBe("file");
    expect(chatMediaKind("audio/webm")).toBe("voice");
  });

  it("у голоса свой потолок: речь длинная, но лёгкая", () => {
    expect(chatMediaLimit("voice")).toBe(PRO_VOICE_MAX_BYTES);
    expect(chatMediaLimit("photo")).toBe(PRO_ATTACH_MAX_BYTES);
    expect(PRO_VOICE_MAX_BYTES).toBeLessThan(PRO_ATTACH_MAX_BYTES);
  });

  it("адрес вложения ведёт в наш маршрут с проверкой, а не в /uploads/", () => {
    expect(chatMediaUrl("m1", `${"b".repeat(24)}.png`)).toBe(`/api/pro-chat-file/m1/${"b".repeat(24)}.png`);
  });
});

describe("опознание по первым байтам", () => {
  it("картинки, документ и голос узнаются по магии", () => {
    expect(sniffChatMedia(head(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))?.ext).toBe("png");
    expect(sniffChatMedia(head(0xff, 0xd8, 0xff, 0xe0))?.ext).toBe("jpg");
    expect(sniffChatMedia(ascii("%PDF-1.7"))?.kind).toBe("file");
    expect(sniffChatMedia(head(0x1a, 0x45, 0xdf, 0xa3))?.kind).toBe("voice");
    expect(sniffChatMedia(ascii("OggS"))?.kind).toBe("voice");
    expect(sniffChatMedia(ascii("ftyp", 4))?.ext).toBe("m4a");
  });

  it("svg и просто текст не опознаются вовсе — заявленному типу мы не верим", () => {
    expect(sniffChatMedia(ascii("<svg xmlns"))).toBeNull();
    expect(sniffChatMedia(ascii("hello"))).toBeNull();
  });
});

describe("разбор колонки и точки", () => {
  it("мусор отбрасывается, потолок на сообщение держится", () => {
    const good = { name: `${"c".repeat(24)}.png`, filename: "a.png", size: 10, mime: "image/png", at: "" };
    expect(parseProAttachments([good]).length).toBe(1);
    expect(parseProAttachments([{ ...good, mime: "image/svg+xml" }]).length).toBe(0);
    expect(parseProAttachments([{ ...good, name: "../x.png" }]).length).toBe(0);
    expect(parseProAttachments("nonsense").length).toBe(0);
    expect(parseProAttachments(Array(10).fill(good)).length).toBe(PRO_ATTACH_PER_MESSAGE);
  });

  it("имя файла человека чистится от разметки — его показывает экран", () => {
    const row = parseProAttachments([
      { name: `${"d".repeat(24)}.pdf`, filename: '<img src=x onerror="1">счёт.pdf', size: 1, mime: "application/pdf" },
    ])[0];
    expect(row.filename).not.toContain("<");
    expect(row.filename).toContain("счёт.pdf");
  });

  it("(0,0) точкой не считается — это незаполненная форма, а не Атлантика", () => {
    expect(parseProGeo(0, 0, "")).toBeNull();
    expect(parseProGeo("50.0874", "14.4213", " у входа ")).toEqual({
      lat: 50.0874,
      lon: 14.4213,
      label: "у входа",
    });
    expect(parseProGeo(91, 10, null)).toBeNull();
    expect(parseProGeo("не число", 10, null)).toBeNull();
    expect(parseProGeo(50, 14, "")?.label).toBeNull();
  });
});

describe("сообщение из одного вложения законно", () => {
  it("текст обязателен только когда нет ни файла, ни точки", () => {
    expect(bodyRequired({ attachments: 0, geo: false })).toBe(true);
    expect(bodyRequired({ attachments: 1, geo: false })).toBe(false);
    expect(bodyRequired({ attachments: 0, geo: true })).toBe(false);
  });

  it("правило одно и у заказчика, и у специалиста", () => {
    const ctx = {
      blocked: false,
      profileEnabled: true,
      threadExists: true,
      self: false,
      todayCount: 0,
      unansweredCount: 0,
    };
    expect(validateCustomerPost("", ctx)).toEqual({ ok: false, reason: "body_required" });
    expect(validateCustomerPost("", { ...ctx, withMedia: true }).ok).toBe(true);
    expect(validateSpecialistReply("")).toEqual({ ok: false, reason: "body_required" });
    expect(validateSpecialistReply("", { withMedia: true }).ok).toBe(true);
  });

  it("блокировка старше вложения: в закрытую нитку файл не уходит", () => {
    const res = validateCustomerPost("", {
      blocked: true,
      profileEnabled: true,
      threadExists: true,
      self: false,
      todayCount: 0,
      unansweredCount: 0,
      withMedia: true,
    });
    expect(res).toEqual({ ok: false, reason: "blocked" });
  });

  it("потолок сообщений вложением не обходится", () => {
    const res = validateCustomerPost("", {
      blocked: false,
      profileEnabled: true,
      threadExists: true,
      self: false,
      todayCount: 99,
      unansweredCount: 0,
      withMedia: true,
    });
    expect(res).toEqual({ ok: false, reason: "daily_limit" });
  });
});

describe("слова у каждого отказа", () => {
  it("каждый код, который отдают дверь и маршрут, имеет строку", async () => {
    const { readFileSync } = await import("node:fs");
    const en = JSON.parse(readFileSync("messages/en.json", "utf8")) as {
      proChats: { err: Record<string, string>; mediaPreview: Record<string, string> };
    };
    const codes = [
      // ядро ответа
      "body_required",
      "body_too_long",
      "daily_limit",
      "unanswered_limit",
      "blocked",
      "not_found",
      "unauth",
      // маршрут с файлами и точка (слайс FP)
      "too_many",
      "bad_type",
      "too_large",
      "daily_limit_files",
      "no_mic",
      "no_geo",
      "geo_invalid",
      "empty",
      "failed",
      "bad_form",
      "bad_name",
    ];
    for (const code of codes) expect(en.proChats.err[code], code).toBeTruthy();
    // Превью списка: вложение вместо текста называется словами, а не пустой строкой.
    for (const kind of ["photo", "file", "voice", "geo"]) {
      expect(en.proChats.mediaPreview[kind], kind).toBeTruthy();
    }
  });
});
