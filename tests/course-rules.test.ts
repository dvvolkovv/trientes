import { describe, expect, it } from "vitest";
import {
  accessExpiry,
  accessState,
  canWatch,
  courseDuration,
  courseOfferAllowed,
  isCourseKind,
  nextPosition,
  parseCourseTerms,
  parseLessonInput,
} from "@/lib/courses/rules";
import { signCourseMedia } from "@/lib/courses/sign";
import { isSafeLessonFileName, isMp4Head, lessonFilePath, newLessonFileName } from "@/lib/courses/media";
import { deviceLabel, hashDeviceKey, isDeviceKey, newDeviceKey } from "@/lib/courses/device";
import en from "../messages/en.json";

/**
 * Видеокурс (слайс EC). Правила держат границу: что считается курсом, кто вправе его
 * продавать, когда ссылка выдаётся, и чем пустое поле отличается от нуля.
 */
describe("уроки и условия", () => {
  it("урок без названия не заводится, минуты — целые", () => {
    expect(parseLessonInput({ title: "  ", note: "", durationMin: "", freePreview: false })).toEqual({
      ok: false,
      reason: "title_required",
    });
    expect(parseLessonInput({ title: "Урок 1", note: "", durationMin: "12.5", freePreview: false })).toEqual({
      ok: false,
      reason: "duration_invalid",
    });
    const ok = parseLessonInput({ title: " Урок 1 ", note: " про дыхание ", durationMin: "45", freePreview: true });
    expect(ok).toEqual({ ok: true, values: { title: "Урок 1", note: "про дыхание", durationMin: 45, freePreview: true } });
  });

  it("пустые минуты — это «не указано», а не ноль", () => {
    const ok = parseLessonInput({ title: "x", note: "", durationMin: "", freePreview: false });
    expect(ok.ok && ok.values.durationMin).toBe(null);
  });

  it("пустые условия доступа означают отсутствие ограничения", () => {
    expect(parseCourseTerms("", "")).toEqual({ ok: true, terms: { accessDays: null, deviceLimit: null } });
    expect(parseCourseTerms("30", "3")).toEqual({ ok: true, terms: { accessDays: 30, deviceLimit: 3 } });
    expect(parseCourseTerms("0", "")).toEqual({ ok: false, reason: "access_days_invalid" });
    expect(parseCourseTerms("", "100")).toEqual({ ok: false, reason: "device_limit_invalid" });
  });

  it("срок считается с выдачи", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    expect(accessExpiry(null, now)).toBe(null);
    expect(accessExpiry(30, now)?.toISOString()).toBe("2027-01-05T10:00:00.000Z");
  });

  it("общая длительность считается, а неполнота названа", () => {
    expect(courseDuration([{ durationMin: 30 }, { durationMin: 45 }])).toEqual({
      lessons: 2,
      minutes: 75,
      partial: false,
    });
    expect(courseDuration([{ durationMin: 30 }, { durationMin: null }]).partial).toBe(true);
  });

  it("следующее место — после последнего, а не по числу строк", () => {
    expect(nextPosition([{ position: 1 }, { position: 7 }])).toBe(8);
    expect(nextPosition([])).toBe(1);
  });
});

describe("кто и что смотрит", () => {
  const live = { expiresAt: null, revokedAt: null, deviceLimit: null };

  it("урока без файла не смотрит никто, даже с доступом", () => {
    expect(canWatch({ lesson: { freePreview: true, videoPath: null }, access: live })).toEqual({
      ok: false,
      reason: "no_video",
    });
  });

  it("бесплатный урок смотрят без входа", () => {
    expect(canWatch({ lesson: { freePreview: true, videoPath: "cl.mp4" }, access: null })).toEqual({ ok: true });
  });

  it("платный урок без доступа закрыт, с живым доступом открыт", () => {
    expect(canWatch({ lesson: { freePreview: false, videoPath: "cl.mp4" }, access: null })).toEqual({
      ok: false,
      reason: "need_access",
    });
    expect(canWatch({ lesson: { freePreview: false, videoPath: "cl.mp4" }, access: live })).toEqual({ ok: true });
  });

  it("истёкший срок гасит доступ сам, отозванный — своим кодом", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    const expired = { expiresAt: new Date("2026-12-01T00:00:00Z"), revokedAt: null, deviceLimit: null };
    expect(accessState(expired, now)).toBe("expired");
    expect(canWatch({ lesson: { freePreview: false, videoPath: "x" }, access: expired, now })).toEqual({
      ok: false,
      reason: "access_expired",
    });
    const revoked = { expiresAt: null, revokedAt: now, deviceLimit: null };
    expect(canWatch({ lesson: { freePreview: false, videoPath: "x" }, access: revoked, now })).toEqual({
      ok: false,
      reason: "access_revoked",
    });
    // Отзыв сильнее срока: человек должен прочесть причину, а не «срок вышел».
    expect(accessState({ expiresAt: new Date("2026-12-01T00:00:00Z"), revokedAt: now }, now)).toBe("revoked");
  });

  it("лимит устройств бьёт только по новому устройству", () => {
    const access = { expiresAt: null, revokedAt: null, deviceLimit: 2 };
    const lesson = { freePreview: false, videoPath: "x" };
    expect(canWatch({ lesson, access, deviceCount: 2, deviceKnown: false })).toEqual({
      ok: false,
      reason: "device_limit",
    });
    expect(canWatch({ lesson, access, deviceCount: 2, deviceKnown: true })).toEqual({ ok: true });
    // Бесплатный урок лимитом не считается: он относится к обещанию продавца, а не к витрине.
    expect(canWatch({ lesson: { freePreview: true, videoPath: "x" }, access, deviceCount: 9 })).toEqual({ ok: true });
  });
});

describe("кто вправе продавать курс", () => {
  const product = { kind: "DIGITAL", lessonCount: 3, ownerCompanyId: "own", createdByCompanyId: "made" };

  it("курс с уроками продаёт только хозяин или создатель", () => {
    expect(courseOfferAllowed(product, "own")).toBe(true);
    expect(courseOfferAllowed(product, "made")).toBe(false);
    expect(courseOfferAllowed({ ...product, ownerCompanyId: null }, "made")).toBe(true);
    expect(courseOfferAllowed(product, "neighbour")).toBe(false);
  });

  it("правило не касается товара и цифровой позиции без уроков", () => {
    expect(courseOfferAllowed({ ...product, kind: "GOODS" }, "neighbour")).toBe(true);
    expect(courseOfferAllowed({ ...product, lessonCount: 0 }, "neighbour")).toBe(true);
    expect(isCourseKind("DIGITAL")).toBe(true);
    expect(isCourseKind("CLASS")).toBe(false);
  });
});

describe("файлы и подпись", () => {
  it("имя файла своё, чужое не принимается", () => {
    const name = newLessonFileName();
    expect(isSafeLessonFileName(name)).toBe(true);
    expect(isSafeLessonFileName("../../etc/passwd")).toBe(false);
    expect(isSafeLessonFileName("cl-xx.mp4")).toBe(false);
    expect(lessonFilePath("../../etc/passwd")).toBe(null);
    expect(lessonFilePath(name)).toContain(name);
  });

  it("тип читается по байтам, а не по заявленному", () => {
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(4)]);
    expect(isMp4Head(mp4)).toBe(true);
    expect(isMp4Head(Buffer.from("<svg xmlns=...>"))).toBe(false);
    expect(isMp4Head(Buffer.alloc(4))).toBe(false);
  });

  it("подпись считается по формату nginx и зависит от файла", () => {
    const prev = process.env.COURSE_LINK_SECRET;
    process.env.COURSE_LINK_SECRET = "secret";
    const now = new Date("2026-12-06T10:00:00Z");
    const a = signCourseMedia("cl-aaaaaaaaaaaaaaaaaaaaaaaa.mp4", now);
    const b = signCourseMedia("cl-bbbbbbbbbbbbbbbbbbbbbbbb.mp4", now);
    expect(a?.url).toMatch(/^\/course-media\/cl-a+\.mp4\?md5=[\w-]+&e=\d+$/);
    expect(a?.url).not.toBe(b?.url);
    // Срок — в самой ссылке: nginx читает его из `e`, и подделать его нельзя, не сломав md5.
    expect(a?.expiresAt.getTime()).toBe(now.getTime() + 6 * 60 * 60 * 1000);
    delete process.env.COURSE_LINK_SECRET;
    // Нет ключа — нет и ссылки: 403 от nginx человек прочитал бы как «не работает».
    expect(signCourseMedia("cl-aaaaaaaaaaaaaaaaaaaaaaaa.mp4", now)).toBe(null);
    if (prev) process.env.COURSE_LINK_SECRET = prev;
  });

  it("ключ устройства — свой, в базе только хеш", () => {
    const key = newDeviceKey();
    expect(isDeviceKey(key)).toBe(true);
    expect(isDeviceKey("нет")).toBe(false);
    expect(hashDeviceKey(key)).toHaveLength(64);
    expect(hashDeviceKey(key)).not.toContain(key);
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14) Chrome/120")).toBe("Chrome, Android");
    expect(deviceLabel(null)).toBe(null);
  });
});

describe("слова", () => {
  it("у каждой причины отказа просмотра есть фраза", () => {
    const words = (en as Record<string, any>).course.watchError as Record<string, string>;
    for (const reason of ["no_video", "need_access", "access_expired", "access_revoked", "device_limit"]) {
      expect(words[reason], reason).toBeTruthy();
    }
  });

  it("у каждого состояния доступа есть фраза в обоих кабинетах", () => {
    const mine = (en as Record<string, any>).myCourses.state as Record<string, string>;
    const studio = (en as Record<string, any>).cabinetCourses.studio.state as Record<string, string>;
    for (const state of ["live", "expired", "revoked"]) {
      expect(mine[state], state).toBeTruthy();
      expect(studio[state], state).toBeTruthy();
    }
  });

  it("подписи кнопок уроков не повторяются", () => {
    // Две цели с одной подписью неоднозначны и для человека, и для e2e (правило AI).
    const s = (en as Record<string, any>).cabinetCourses.studio as Record<string, string>;
    const labels = [s.up, s.down, s.addVideo, s.replaceVideo, s.edit, s.remove, s.add, s.saveEdit, s.grant, s.revoke];
    expect(new Set(labels).size).toBe(labels.length);
  });
});
