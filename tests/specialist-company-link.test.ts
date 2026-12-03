import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import {
  busyWithInternalTask,
  companyMarkVisible,
  memberInviteExpiry,
  memberInviteState,
  MEMBER_INVITE_TTL_DAYS,
} from "../src/lib/specialists/company-link";

const base = {
  acceptedAt: null as Date | null,
  declinedAt: null as Date | null,
  revokedAt: null as Date | null,
  expiresAt: new Date("2026-12-20T00:00:00Z"),
};
const now = new Date("2026-12-03T12:00:00Z");

describe("состояние адресного приглашения", () => {
  it("живое приглашение ждёт", () => {
    expect(memberInviteState(base, now)).toBe("pending");
  });

  it("отказ, отзыв и срок различаются", () => {
    expect(memberInviteState({ ...base, declinedAt: now }, now)).toBe("declined");
    expect(memberInviteState({ ...base, revokedAt: now }, now)).toBe("revoked");
    expect(memberInviteState({ ...base, expiresAt: new Date("2026-12-01T00:00:00Z") }, now)).toBe(
      "expired",
    );
  });

  // Принятое остаётся принятым и через год: строка журнала не должна менять
  // смысл со временем (тот же мотив, что у «решено» у дела комплайнса).
  it("принятое приглашение не становится просроченным", () => {
    const row = { ...base, acceptedAt: now, expiresAt: new Date("2026-12-01T00:00:00Z") };
    expect(memberInviteState(row, new Date("2027-06-01T00:00:00Z"))).toBe("accepted");
  });

  it("срок — четырнадцать дней", () => {
    const until = memberInviteExpiry(now);
    expect(Math.round((until.getTime() - now.getTime()) / 86_400_000)).toBe(MEMBER_INVITE_TTL_DAYS);
  });
});

describe("отметка компании", () => {
  // Два согласия: человек принял привязку (иначе строки членства нет вовсе), а
  // предприятие включило флаг. Снять отметку может каждая сторона — и платформа
  // надзором (AR), поэтому снятое предприятие отметки не даёт.
  it("нужен и флаг предприятия, и живое предприятие", () => {
    expect(companyMarkVisible({ canActForCompany: true, companyPublic: true })).toBe(true);
    expect(companyMarkVisible({ canActForCompany: false, companyPublic: true })).toBe(false);
    expect(companyMarkVisible({ canActForCompany: true, companyPublic: false })).toBe(false);
  });
});

describe("занятость внутренней задачей", () => {
  // Назначенная, но не взятая задача сегодня ничего не занимает: поручение на
  // следующую неделю не должно снимать человека с карты сейчас.
  it("скрывает только взятую задачу", () => {
    expect(busyWithInternalTask(["IN_PROGRESS"])).toBe(true);
    expect(busyWithInternalTask(["NEW", "ON_REVIEW", "DONE", "CANCELLED"])).toBe(false);
    expect(busyWithInternalTask([])).toBe(false);
  });
});

describe("слова привязки", () => {
  const members = (en as unknown as { business: { members: Record<string, unknown> } }).business.members;
  const invites = (
    en as unknown as { cabinet: { companies: { invites: Record<string, unknown> } } }
  ).cabinet.companies.invites;

  it("у переключателя «от имени компании» есть подпись и объяснение", () => {
    expect(typeof members.actsForCompany).toBe("string");
    expect(typeof members.actsForCompanyHint).toBe("string");
    expect(typeof members.specialistProfile).toBe("string");
  });

  // Приглашённому и позвавшему нужны разные слова: у одного вопрос, у другого
  // отчёт об отправке. Одна фраза на оба случая обманывала бы зовущего —
  // человек в команду ещё не вошёл.
  it("отправленное приглашение названо ожиданием, а не членством", () => {
    expect(typeof members.inviteSentPending).toBe("string");
    expect(String(members.inviteSentPending)).not.toBe(String(members.inviteSuccess));
  });

  it("у приглашения в кабинете есть обе кнопки и объяснение", () => {
    for (const key of ["title", "role", "hint", "accept", "decline"]) {
      expect(typeof invites[key], key).toBe("string");
    }
  });

  it("отказы приглашения говорят словами", () => {
    const errors = invites.errors as Record<string, string>;
    for (const key of ["unauth", "not_found", "not_pending"]) {
      expect(typeof errors[key], key).toBe("string");
    }
  });
});
