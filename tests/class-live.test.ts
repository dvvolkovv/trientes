import { describe, expect, it } from "vitest";
import {
  LIVE_CLOSES_AFTER_MIN,
  LIVE_OPENS_DEFAULT_MIN,
  REMIND_ONLINE_MIN,
  REMIND_ONSITE_MIN,
  liveAccess,
  livePlatformLabel,
  liveUrlOf,
  opensMinutesOf,
  reminderAt,
  reminderDue,
  validateLive,
} from "@/lib/classes/live";
import { LIVE_REASONS } from "@/lib/classes/live";
import { bookingAllowed, expandSeries, seatsLeft } from "@/lib/classes/rules";
import en from "../messages/en.json";

const known = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const ROOM = "https://zoom.example/j/123";
const OWN = "https://meet.example/own";

function slot(over: Partial<Parameters<typeof liveAccess>[0]> = {}) {
  return {
    online: true,
    status: "SCHEDULED" as const,
    startsAt: new Date("2026-12-10T18:00:00.000Z"),
    endsAt: new Date("2026-12-10T19:00:00.000Z"),
    liveUrl: null as string | null,
    ...over,
  };
}

describe("поля трансляции", () => {
  it("пустой ввод законен: трансляции у занятия может не быть вовсе", () => {
    const r = validateLive({ platform: null, platformCustom: null, url: null, opensMin: null });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({ platform: null, platformCustom: null, url: null, opensMin: null });
  });

  it("только https: пароль от комнаты по http уходит в открытом виде", () => {
    expect(validateLive({ platform: null, platformCustom: null, url: "http://zoom.example/j/1", opensMin: null })).toEqual({
      ok: false,
      reason: "live_url_invalid",
    });
    expect(validateLive({ platform: null, platformCustom: null, url: "javascript:alert(1)", opensMin: null })).toEqual({
      ok: false,
      reason: "live_url_invalid",
    });
    // Разбор — парсером адресов, а не регуляркой: подложный логин на чужом хосте
    // регулярка «начинается на https://zoom» прочитала бы как Zoom.
    expect(validateLive({ platform: null, platformCustom: null, url: "zoom.example/j/1", opensMin: null })).toEqual({
      ok: false,
      reason: "live_url_invalid",
    });
  });

  it("«другая платформа» без названия не принимается: покупателю надо знать, что поставить", () => {
    expect(validateLive({ platform: "other", platformCustom: " ", url: null, opensMin: null })).toEqual({
      ok: false,
      reason: "platform_name_required",
    });
    const ok = validateLive({ platform: "other", platformCustom: "Boomstream", url: null, opensMin: null });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.platformCustom).toBe("Boomstream");
  });

  it("платформа — только из реестра, окно раскрытия — целое от нуля до суток", () => {
    expect(validateLive({ platform: "skype", platformCustom: null, url: null, opensMin: null })).toEqual({
      ok: false,
      reason: "platform_invalid",
    });
    expect(validateLive({ platform: null, platformCustom: null, url: null, opensMin: "1441" })).toEqual({
      ok: false,
      reason: "opens_invalid",
    });
    // Ноль законен: «ровно к началу».
    const zero = validateLive({ platform: null, platformCustom: null, url: null, opensMin: "0" });
    expect(zero.ok).toBe(true);
    if (zero.ok) expect(zero.value.opensMin).toBe(0);
  });

  it("название платформы: из реестра — метка, у «другой» — слова продавца как есть", () => {
    expect(livePlatformLabel("zoom", null)).toBe("Zoom");
    expect(livePlatformLabel("other", "Boomstream")).toBe("Boomstream");
    expect(livePlatformLabel("other", " ")).toBeNull();
    expect(livePlatformLabel(null, "Boomstream")).toBeNull();
  });

  it("ссылка занятия сильнее постоянной комнаты предложения", () => {
    expect(liveUrlOf({ liveUrl: OWN }, { liveUrl: ROOM })).toBe(OWN);
    expect(liveUrlOf({ liveUrl: null }, { liveUrl: ROOM })).toBe(ROOM);
    expect(liveUrlOf({ liveUrl: null }, null)).toBeNull();
    expect(opensMinutesOf(null)).toBe(LIVE_OPENS_DEFAULT_MIN);
    expect(opensMinutesOf({ liveOpensMin: 60 })).toBe(60);
    expect(opensMinutesOf({ liveOpensMin: 0 })).toBe(0);
  });
});

describe("правило раскрытия ссылки", () => {
  const offer = { liveUrl: ROOM, liveOpensMin: 15 };
  const booked = { status: "BOOKED" as const };

  it("рано — ссылки нет, названо время открытия", () => {
    const r = liveAccess(slot(), offer, booked, new Date("2026-12-10T17:30:00.000Z"));
    expect(r.state).toBe("early");
    expect(r.url).toBeUndefined();
    expect(r.opensAt?.toISOString()).toBe("2026-12-10T17:45:00.000Z");
  });

  it("в окне — ссылка; после конца плюс полчаса — закрыто", () => {
    expect(liveAccess(slot(), offer, booked, new Date("2026-12-10T17:46:00.000Z"))).toMatchObject({
      state: "open",
      url: ROOM,
    });
    const closes = new Date(slot().endsAt.getTime() + LIVE_CLOSES_AFTER_MIN * 60_000);
    expect(liveAccess(slot(), offer, booked, new Date(closes.getTime() - 60_000)).state).toBe("open");
    expect(liveAccess(slot(), offer, booked, new Date(closes.getTime() + 60_000)).state).toBe("ended");
  });

  it("отменённое занятие и снятая запись ссылки не дают", () => {
    const at = new Date("2026-12-10T17:50:00.000Z");
    expect(liveAccess(slot({ status: "CANCELLED" }), offer, booked, at).state).toBe("cancelled");
    expect(liveAccess(slot(), offer, { status: "CANCELLED" }, at).state).toBe("cancelled");
  });

  it("не онлайн и без ссылки — свои состояния, а не молчание", () => {
    const at = new Date("2026-12-10T17:50:00.000Z");
    expect(liveAccess(slot({ online: false }), offer, booked, at).state).toBe("not_online");
    expect(liveAccess(slot(), { liveUrl: null, liveOpensMin: null }, booked, at).state).toBe("no_link");
  });

  it("у каждого состояния, кроме открытого окна, есть слова на экране", () => {
    for (const state of ["early", "ended", "no_link", "cancelled"] as const) {
      expect(en.classes.live.state[state], state).toBeTruthy();
    }
  });
});

describe("время напоминания", () => {
  const onsite = { online: false, startsAt: new Date("2026-12-10T18:00:00.000Z"), status: "SCHEDULED" as const };
  const online = { online: true, startsAt: new Date("2026-12-10T18:00:00.000Z"), status: "SCHEDULED" as const };

  it("очно — заранее, чтобы доехать", () => {
    expect(reminderAt(onsite, { liveOpensMin: null }).toISOString()).toBe(
      new Date(onsite.startsAt.getTime() - REMIND_ONSITE_MIN * 60_000).toISOString(),
    );
  });

  it("онлайн — в момент раскрытия ссылки: письмо несёт саму ссылку", () => {
    expect(reminderAt(online, { liveOpensMin: 60 }).toISOString()).toBe("2026-12-10T17:00:00.000Z");
    // Продавец раскрывает ссылку позже, чем мы готовы напомнить — письмо всё равно
    // уходит за десять минут и честно говорит, когда ссылка появится.
    expect(reminderAt(online, { liveOpensMin: 0 }).toISOString()).toBe(
      new Date(online.startsAt.getTime() - REMIND_ONLINE_MIN * 60_000).toISOString(),
    );
  });

  it("пора или нет: до времени нет, после — да, начавшееся и отменённое — никогда", () => {
    const offer = { liveOpensMin: 15 };
    expect(reminderDue(online, offer, new Date("2026-12-10T17:40:00.000Z"))).toBe(false);
    expect(reminderDue(online, offer, new Date("2026-12-10T17:46:00.000Z"))).toBe(true);
    expect(reminderDue(online, offer, new Date("2026-12-10T18:00:01.000Z"))).toBe(false);
    expect(reminderDue({ ...online, status: "CANCELLED" }, offer, new Date("2026-12-10T17:50:00.000Z"))).toBe(false);
  });
});

describe("мест без ограничения", () => {
  function series(capacity: number | null, online: boolean) {
    return expandSeries(
      {
        startDay: "2026-12-10",
        time: "19:00",
        durationMin: 60,
        capacity,
        online,
        timezone: "Europe/Vienna",
        weekdays: [],
        weeks: 1,
      },
      { now: new Date("2026-12-01T00:00:00.000Z"), knownTimezone: known },
    );
  }

  it("безлимит законен у онлайна и запрещён у зала", () => {
    expect(series(null, true).ok).toBe(true);
    expect(series(null, false)).toEqual({ ok: false, reason: "capacity_invalid" });
  });

  it("свободных мест «не ограничено», и это не ноль", () => {
    expect(seatsLeft({ status: "SCHEDULED", startsAt: new Date(), capacity: null, bookedSeats: 999 })).toBeNull();
    expect(seatsLeft({ status: "SCHEDULED", startsAt: new Date(), capacity: 10, bookedSeats: 10 })).toBe(0);
  });

  it("на безлимитное занятие записывают и после тысячи записей", () => {
    const r = bookingAllowed(
      { status: "SCHEDULED", startsAt: new Date("2026-12-10T18:00:00.000Z"), capacity: null, bookedSeats: 1000 },
      { now: new Date("2026-12-01T00:00:00.000Z"), alreadyBooked: false, futureBookings: 0 },
    );
    expect(r.ok).toBe(true);
  });
});

describe("слова у каждого отказа", () => {
  it("причину отказа видно словами и в предложении, и в форме расписания", () => {
    const offers = en.offers.error as Record<string, string>;
    for (const reason of LIVE_REASONS) {
      expect(offers[reason], reason).toBeTruthy();
    }
    // Форма расписания отказывает только по ссылке: платформа и окно живут в предложении.
    expect((en.cabinetClasses.form.error as Record<string, string>).live_url_invalid).toBeTruthy();
  });
});
