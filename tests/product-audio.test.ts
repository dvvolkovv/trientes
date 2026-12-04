import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  AUDIO_CHAPTERS,
  audioStale,
  audioTextHash,
  availableChapters,
  chapterText,
  initialChannel,
  isOwnProductMedia,
  SCREEN_CHANNELS,
  screenChannels,
  type AttrWords,
} from "../src/lib/products/audio";

/** Словарь-пустышка: слова берутся из переводов, а правилу нужен только их вид. */
const words: AttrWords = {
  label: (k) => `[${k}]`,
  // Закрытый список оборачиваем, свободное значение остаётся как есть — ровно как в
  // настоящем словаре (`audioWordsFor`).
  value: (k, v) => (k === "level" ? `<${v}>` : v),
  unit: (u) => `(${u})`,
};

const yoga = {
  name: "Хатха-йога",
  brand: "Sangita",
  description: "Спокойная практика на час.",
  usage: "Приходите за десять минут до начала.",
  kind: "CLASS",
  category: "services",
  attributes: [
    { key: "forWhom", value: "Для начинающих" },
    { key: "level", value: "beginner" },
    { key: "duration", value: "60" },
    { key: "bringWith", value: "Коврик" },
  ],
};

describe("главы аудиоверсии паспорта", () => {
  it("«что это» — название, бренд и описание", () => {
    expect(chapterText("WHAT", yoga, words)).toBe("Хатха-йога, Sangita. Спокойная практика на час.");
  });

  it("«для кого» собирается из атрибутов словами, а не ключами", () => {
    const text = chapterText("WHO", yoga, words);
    expect(text).toContain("[forWhom]: Для начинающих");
    // Закрытый список обязан прозвучать словом: `beginner` слушателю ничего не говорит.
    expect(text).toContain("[level]: <beginner>");
    expect(text).not.toContain("duration");
  });

  it("«как пользоваться» — применение и уточнения с единицами", () => {
    // Двойной точки быть не должно: синтез читает «начала.. коврик» как заикание.
    expect(chapterText("HOW", yoga, words)).toBe("Приходите за десять минут до начала. [bringWith]: Коврик.");
  });

  it("глава без текста не существует вовсе", () => {
    const bare = { ...yoga, usage: null, attributes: [] };
    expect(chapterText("HOW", bare, words)).toBe("");
    expect(availableChapters(bare, words)).toEqual(["WHAT"]);
    expect(availableChapters(yoga, words)).toEqual([...AUDIO_CHAPTERS]);
  });
});

describe("отпечаток текста", () => {
  it("тот же текст — тот же отпечаток, с пробелами по краям тоже", () => {
    expect(audioTextHash("  привет  ")).toBe(audioTextHash("привет"));
  });

  it("запись без отпечатка не считается устаревшей: мы не знаем, по какому тексту её читали", () => {
    expect(audioStale({ textHash: null }, "любой текст")).toBe(false);
  });

  it("разошёлся — устарела", () => {
    const h = audioTextHash("первый");
    expect(audioStale({ textHash: h }, "первый")).toBe(false);
    expect(audioStale({ textHash: h }, "второй")).toBe(true);
  });
});

describe("адрес записи", () => {
  it("только наш корень этого предприятия", () => {
    expect(isOwnProductMedia("/uploads/products/c1/a.mp3", "c1")).toBe(true);
    expect(isOwnProductMedia("/uploads/products/c2/a.mp3", "c1")).toBe(false);
    expect(isOwnProductMedia("https://evil.example/a.mp3", "c1")).toBe(false);
    expect(isOwnProductMedia("/uploads/products/c1/../../etc/passwd", "c1")).toBe(false);
  });
});

describe("каналы баннера-экрана", () => {
  const none = { photoCount: 0, hasVideo: false, audioCount: 0, hasUsage: false, manualCount: 0, promoCount: 0 };

  it("пустых каналов не бывает", () => {
    expect(screenChannels(none)).toEqual([]);
  });

  it("каждый канал включается своим материалом", () => {
    expect(screenChannels({ ...none, photoCount: 2 })).toEqual(["overview"]);
    expect(screenChannels({ ...none, hasVideo: true })).toEqual(["overview"]);
    expect(screenChannels({ ...none, audioCount: 1 })).toEqual(["listen"]);
    expect(screenChannels({ ...none, hasUsage: true })).toEqual(["usage"]);
    expect(screenChannels({ ...none, manualCount: 1 })).toEqual(["manual"]);
    expect(screenChannels({ ...none, promoCount: 1 })).toEqual(["promo"]);
  });

  it("порядок один и тот же, какой бы материал ни был", () => {
    expect(screenChannels({ photoCount: 1, hasVideo: true, audioCount: 3, hasUsage: true, manualCount: 1, promoCount: 1 }))
      .toEqual(["overview", "listen", "usage", "manual", "promo"]);
  });
});

describe("начальный канал", () => {
  it("адресный сильнее умолчания — пересланная ссылка открывает нужную кнопку", () => {
    expect(initialChannel(["overview", "listen"], "listen")).toBe("listen");
  });

  it("канала, которого у паспорта нет, в адресе не слушаем", () => {
    expect(initialChannel(["overview"], "listen")).toBe("overview");
    expect(initialChannel(["overview"], "nonsense")).toBe("overview");
  });

  it("нет каналов — нет экрана", () => {
    expect(initialChannel([], "listen")).toBe(null);
  });
});

describe("слова", () => {
  const screen = (en as Record<string, any>).products.screen;
  const studio = (en as Record<string, any>).cabinetProducts.audio;

  it("у каждого канала есть подпись", () => {
    for (const c of SCREEN_CHANNELS) expect(screen.channel[c], c).toBeTruthy();
  });

  it("у каждой главы есть подпись и в карточке, и в студии", () => {
    for (const c of AUDIO_CHAPTERS) {
      expect(screen.chapter[c], c).toBeTruthy();
      expect(studio.chapter[c], c).toBeTruthy();
    }
    // Четвёртая глава ТЗ читается голосом устройства, но подпись ей нужна тоже.
    expect(screen.chapter.TERMS).toBeTruthy();
  });

  it("подписи каналов не повторяются: нажатие по слову обязано быть однозначным", () => {
    const labels = SCREEN_CHANNELS.map((c) => screen.channel[c]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("журнал читается фразой, а не кодом", () => {
    const actions = (en as Record<string, any>).cabinetJournal.actions;
    for (const code of ["PRODUCT_VOICED", "PRODUCT_AUDIO_SET", "PRODUCT_AUDIO_REMOVED"]) {
      expect(actions[code], code).toBeTruthy();
    }
  });
});
