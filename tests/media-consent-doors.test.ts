import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import { refLabelKey } from "@/lib/media/refs";

/**
 * Граница слайса EK: у каждой двери загрузки публичного медиа обязаны стоять **две**
 * вещи — согласие на права и запись файла в реестр. Забытая дверь означала бы материал
 * без согласия и без следа «кто это принёс», то есть жалобу правообладателя, на которую
 * некому ответить. Тот же приём, что `tests/outbound-timeouts.test.ts` и
 * `tests/cabinet-back-button.test.ts`.
 */
const DOORS = [
  "src/app/api/products/media/upload/route.ts",
  "src/app/api/review-photo/upload/route.ts",
  "src/app/api/mini/media/upload/route.ts",
  "src/app/api/ads/media/upload/route.ts",
  "src/app/api/course-video/upload/route.ts",
  // Слайс GL: сохранение картинки, сделанной ИИ, — такая же дверь загрузки.
  "src/app/api/products/image/[jobId]/save/route.ts",
];

const REF_KINDS = [
  "PRODUCT_PHOTO",
  "PRODUCT_VIDEO",
  "PRODUCT_AUDIO",
  "REVIEW_PHOTO",
  "MINI_PHOTO",
  "MINI_VIDEO",
  "AD_SLIDE",
  "AD_AUDIO",
  "COURSE_VIDEO",
] as const;

describe("двери загрузки медиа", () => {
  it("каждая спрашивает согласие на права", () => {
    const missing = DOORS.filter((f) => !readFileSync(f, "utf8").includes("rightsConfirmed("));
    expect(missing).toEqual([]);
  });

  it("каждая пишет файл в реестр согласий", () => {
    const missing = DOORS.filter((f) => !readFileSync(f, "utf8").includes("registerMediaAsset("));
    expect(missing).toEqual([]);
  });

  it("клиент посылает флаг прав, а не надеется на умолчание", () => {
    const clients = [
      "src/components/product/sections.tsx",
      "src/components/product/review-form.tsx",
      "src/components/mini/media-field.tsx",
      "src/components/ads/ad-form.tsx",
      "src/components/ads/ad-voice-field.tsx",
      "src/components/product/audio-studio.tsx",
      "src/components/product/course-studio.tsx",
    ];
    const missing = clients.filter((f) => !readFileSync(f, "utf8").includes("rights"));
    expect(missing).toEqual([]);
  });
});

describe("подписи мест, где стоял материал", () => {
  it("у каждого вида ссылки есть слова", () => {
    const labels = (en as unknown as {
      admin: { case: { media: { refs: Record<string, string> } } };
    }).admin.case.media.refs;
    const missing = REF_KINDS.filter((k) => !labels[k]);
    expect(missing).toEqual([]);
    expect(refLabelKey("AD_SLIDE")).toBe("refs.AD_SLIDE");
  });

  it("слов для исчезнувших видов нет", () => {
    const labels = (en as unknown as {
      admin: { case: { media: { refs: Record<string, string> } } };
    }).admin.case.media.refs;
    const extra = Object.keys(labels).filter((k) => !(REF_KINDS as readonly string[]).includes(k));
    expect(extra).toEqual([]);
  });
});
