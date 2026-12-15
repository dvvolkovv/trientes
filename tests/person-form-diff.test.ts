import { describe, expect, it } from "vitest";
import { changedPersonFields, type PersonFormDraft } from "@/lib/person/form-diff";

/**
 * Что именно изменено в форме «О себе и резюме» (слайс GM).
 *
 * Правило чистое и под тестом затем, что от него зависит вид кнопки: пока
 * изменений нет, «Сохранить» стоит тихой (просьба владельца 15.12.2026 —
 * «притушить, пока сохранено»). Ложное «изменено» вернуло бы кнопку в вечный
 * крик, ложное «не изменено» потеряло бы правку человека, поэтому обе стороны
 * проверяются, а не одна.
 *
 * Сравниваются **нормализованные** значения — ровно те, что уйдут на сервер:
 * поставил пробел и стёр — сохранять нечего (приём BD: «не названо» и «пусто»
 * различаются, а пробел значением не является).
 */

const base: PersonFormDraft = {
  bio: "Электрик",
  city: "Прага",
  countryCode: "CZ",
  languages: ["ru", "cs"],
  socials: ["https://t.me/a"],
  skills: ["Щиты"],
  portfolioUrl: "https://example.org/a",
  experience: [{ title: "Электрик", org: "ČEZ", from: "2015", to: "2020", note: "" }],
  education: [],
  certificates: [],
  visibility: { bio: "PUBLIC", city: "COMPANIES", phone: "PRIVATE" },
};

const copy = (patch: Partial<PersonFormDraft>): PersonFormDraft => ({ ...base, ...patch });

describe("changedPersonFields", () => {
  it("у нетронутой формы изменений нет", () => {
    expect(changedPersonFields(base, copy({}))).toEqual([]);
  });

  it("текст «о себе» считается изменением поля bio", () => {
    expect(changedPersonFields(base, copy({ bio: "Электрик и монтажник" }))).toEqual(["bio"]);
  });

  it("город и код страны — одно поле", () => {
    expect(changedPersonFields(base, copy({ countryCode: "AT" }))).toEqual(["city"]);
    expect(changedPersonFields(base, copy({ city: "Брно" }))).toEqual(["city"]);
  });

  it("порядок списков значим: переставленные языки — изменение", () => {
    expect(changedPersonFields(base, copy({ languages: ["cs", "ru"] }))).toEqual(["languages"]);
  });

  it("смена уровня видимости — изменение того поля, к которому уровень относится", () => {
    const next = copy({ visibility: { ...base.visibility, phone: "PUBLIC" } });
    expect(changedPersonFields(base, next)).toEqual(["phone"]);
  });

  it("уровень, равный умолчанию, записью не считается", () => {
    // `experience` по умолчанию PRIVATE: явная запись того же уровня изменением
    // не является — иначе кнопка загоралась бы от одного взгляда на список.
    const next = copy({ visibility: { ...base.visibility, experience: "PRIVATE" } });
    expect(changedPersonFields(base, next)).toEqual([]);
  });

  it("правка записи резюме видна по своему полю", () => {
    const next = copy({
      experience: [{ title: "Электрик", org: "ČEZ", from: "2015", to: "2021", note: "" }],
    });
    expect(changedPersonFields(base, next)).toEqual(["experience"]);
  });

  it("пустая добавленная запись изменением не считается", () => {
    const next = copy({
      experience: [...base.experience, { title: "", org: "", from: "", to: "", note: "" }],
    });
    expect(changedPersonFields(base, next)).toEqual([]);
  });

  it("несколько правок возвращаются в порядке полей, а не в порядке правок", () => {
    const next = copy({
      portfolioUrl: "https://example.org/b",
      bio: "Другое",
      visibility: { ...base.visibility, phone: "PUBLIC" },
    });
    expect(changedPersonFields(base, next)).toEqual(["phone", "bio", "portfolio"]);
  });

  it("лишние пробелы значением не являются", () => {
    expect(changedPersonFields(base, copy({ bio: "  Электрик  " }))).toEqual([]);
    expect(changedPersonFields(base, copy({ city: " Прага" }))).toEqual([]);
  });
});
