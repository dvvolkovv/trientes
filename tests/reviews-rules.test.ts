import { describe, expect, it } from "vitest";
import {
  QUESTION_DAILY_LIMIT,
  REVIEW_PHOTOS_MAX,
  canHideReview,
  reviewPhotos,
  summarizeReviews,
  validateAnswer,
  validateQuestion,
  validateReason,
  validateReview,
} from "@/lib/reviews/rules";
import { ripe, type PurchaseFact } from "@/lib/reviews/eligibility";
import { SCREEN_CHANNELS, screenChannels } from "@/lib/products/audio";

const live = { productLive: true, replied: false };

describe("отзыв пишет только покупатель", () => {
  it("без подтверждённой покупки отзыв не принимается вовсе", () => {
    const r = validateReview({ stars: 5, photoCount: 0, editing: false }, { ...live, proof: null });
    expect(r).toEqual({ ok: false, reason: "not_purchased" });
  });

  it("с покупкой — принимается, и текст необязателен", () => {
    expect(validateReview({ stars: 4, photoCount: 0, editing: false }, { ...live, proof: "SALE" })).toEqual({
      ok: true,
    });
  });

  it("черновик и снятый паспорт отзывов не принимают — это сильнее покупки", () => {
    const r = validateReview(
      { stars: 4, photoCount: 0, editing: false },
      { proof: "SALE", productLive: false, replied: false },
    );
    expect(r).toEqual({ ok: false, reason: "product_unavailable" });
  });

  it("после ответа продавца правка запрещена, а новый отзыв — нет", () => {
    const edit = validateReview(
      { stars: 3, photoCount: 0, editing: true },
      { proof: "SALE", productLive: true, replied: true },
    );
    expect(edit).toEqual({ ok: false, reason: "already_replied" });
  });

  it("оценка только целая и в пределах", () => {
    for (const stars of [0, 6, 4.5, "5", null]) {
      expect(validateReview({ stars, photoCount: 0, editing: false }, { ...live, proof: "SALE" }).ok).toBe(false);
    }
  });

  it("фотографий не больше четырёх", () => {
    const r = validateReview(
      { stars: 5, photoCount: REVIEW_PHOTOS_MAX + 1, editing: false },
      { ...live, proof: "SALE" },
    );
    expect(r).toEqual({ ok: false, reason: "too_many_photos" });
  });
});

describe("запись на занятие даёт право после начала", () => {
  const fact = (proof: PurchaseFact["proof"], at: string): PurchaseFact => ({
    companyId: "c",
    companyName: "Studio",
    proof,
    purchasedAt: new Date(at),
    saleId: null,
    bookingId: null,
    passId: null,
  });

  it("занятие в будущем впечатлением не является", () => {
    expect(ripe(fact("BOOKING", "2026-12-20T10:00:00Z"), new Date("2026-12-04T10:00:00Z"))).toBe(false);
  });

  it("прошедшее занятие — да", () => {
    expect(ripe(fact("BOOKING", "2026-12-01T10:00:00Z"), new Date("2026-12-04T10:00:00Z"))).toBe(true);
  });

  it("чек и абонемент ждать нечего", () => {
    expect(ripe(fact("SALE", "2026-12-20T10:00:00Z"), new Date("2026-12-04T10:00:00Z"))).toBe(true);
    expect(ripe(fact("PASS", "2026-12-20T10:00:00Z"), new Date("2026-12-04T10:00:00Z"))).toBe(true);
  });
});

describe("средняя оценка", () => {
  it("скрытый модератором отзыв в средней не участвует", () => {
    const rows = [
      { stars: 5, hiddenAt: null },
      { stars: 1, hiddenAt: new Date() },
    ];
    expect(summarizeReviews(rows)).toMatchObject({ average: 5, count: 1 });
  });

  it("без отзывов средней нет вовсе, а не ноль", () => {
    expect(summarizeReviews([]).average).toBeNull();
  });

  it("округление до десятой доли", () => {
    const rows = [4, 5, 5].map((stars) => ({ stars, hiddenAt: null }));
    expect(summarizeReviews(rows).average).toBe(4.7);
  });

  it("распределение считает каждую звезду", () => {
    const rows = [5, 5, 3].map((stars) => ({ stars, hiddenAt: null }));
    expect(summarizeReviews(rows).histogram).toMatchObject({ 3: 1, 5: 2, 1: 0 });
  });
});

describe("вопрос", () => {
  it("пустой не принимается", () => {
    expect(validateQuestion("   ", { productLive: true, todayCount: 0 })).toEqual({
      ok: false,
      reason: "body_required",
    });
  });

  it("суточный потолок на человека", () => {
    expect(validateQuestion("как заваривать?", { productLive: true, todayCount: QUESTION_DAILY_LIMIT })).toEqual({
      ok: false,
      reason: "daily_limit",
    });
  });

  it("длинный вопрос отвергается", () => {
    expect(validateQuestion("x".repeat(1001), { productLive: true, todayCount: 0 }).ok).toBe(false);
  });
});

describe("ответ участника", () => {
  it("чужое предприятие участником не является", () => {
    expect(validateAnswer("да", { participant: false, companyActive: true })).toEqual({
      ok: false,
      reason: "not_participant",
    });
  });

  it("участник отвечает", () => {
    expect(validateAnswer("да", { participant: true, companyActive: true })).toEqual({ ok: true });
  });
});

describe("жалоба и скрытие", () => {
  it("причина короче трёх знаков причиной не является", () => {
    expect(validateReason("ок")).toEqual({ ok: false, reason: "reason_too_short" });
    expect(validateReason("мат")).toEqual({ ok: true });
  });

  it("скрывает только сотрудник платформы: жалоба продавца отзыв не гасит", () => {
    expect(canHideReview({ queueAccess: false })).toBe(false);
    expect(canHideReview({ queueAccess: true })).toBe(true);
  });
});

describe("фото отзыва", () => {
  it("чужой адрес фотографией отзыва не считается", () => {
    const photos = reviewPhotos([
      { url: "/uploads/products/rv-1.jpg" },
      { url: "https://evil.example/x.jpg" },
      { url: "/uploads/points/p.jpg" },
    ]);
    expect(photos).toEqual([{ url: "/uploads/products/rv-1.jpg" }]);
  });

  it("больше потолка не отдаётся даже из базы", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ url: `/uploads/products/rv-${i}.jpg` }));
    expect(reviewPhotos(many)).toHaveLength(REVIEW_PHOTOS_MAX);
  });
});

describe("канал «Отзывы» баннер-экрана", () => {
  it("появляется с первым фото покупателя и не раньше", () => {
    const base = { photoCount: 1, hasVideo: false, audioCount: 0, hasUsage: false, manualCount: 0, promoCount: 0 };
    expect(screenChannels(base)).not.toContain("reviews");
    expect(screenChannels({ ...base, reviewPhotoCount: 2 })).toContain("reviews");
  });

  it("у каждого канала есть подпись на экране", async () => {
    const en = (await import("../messages/en.json")).default as Record<string, any>;
    for (const channel of SCREEN_CHANNELS) {
      expect(en.products.screen.channel[channel], channel).toBeTruthy();
    }
  });
});
