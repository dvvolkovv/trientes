import { describe, expect, it } from "vitest";
import { shareFileName, shareText, vcardText } from "@/lib/share/contact-card";

describe("поделиться блоком", () => {
  it("собирает заголовок, строки и ссылку", () => {
    expect(
      shareText({
        title: "Sangita — контакты",
        rows: [["Телефон", "+43 676 7777 212"], ["Почта", "info@sangita.com"]],
        url: "https://trientes.org/ru/companies/c1",
      }),
    ).toBe(
      "Sangita — контакты\nТелефон: +43 676 7777 212\nПочта: info@sangita.com\nhttps://trientes.org/ru/companies/c1",
    );
  });

  it("пустые значения не попадают в текст", () => {
    const text = shareText({ title: "T", rows: [["A", ""], ["B", "  "], ["C", "x"]], url: "u" });
    expect(text).toBe("T\nC: x\nu");
  });
});

describe("карточка контакта", () => {
  const input = {
    displayName: "Sangita",
    legalName: "Sangita GesbR",
    phone: "+43 676 7777 212",
    email: "info@sangita.com",
    website: "https://sangita.com",
    address: "Fleischmarkt 16, 1010 Wien",
    note: "Реквизиты: ATU80768108",
    url: "https://trientes.org/ru/companies/c1",
  };

  it("версия 3.0 — её читают все телефоны", () => {
    expect(vcardText(input)).toContain("VERSION:3.0");
  });

  it("несёт имя, лицо, связь и адрес", () => {
    const card = vcardText(input);
    expect(card).toContain("FN:Sangita");
    expect(card).toContain("ORG:Sangita GesbR");
    expect(card).toContain("TEL;TYPE=WORK,VOICE:+43 676 7777 212");
    expect(card).toContain("EMAIL;TYPE=WORK,INTERNET:info@sangita.com");
    expect(card).toContain("ADR;TYPE=WORK:;;Fleischmarkt 16\\, 1010 Wien;;;;");
    expect(card).toContain("NOTE:Реквизиты: ATU80768108");
  });

  it("без юридического имени ставит витринное — пустого ORG не бывает", () => {
    expect(vcardText({ ...input, legalName: null })).toContain("ORG:Sangita");
  });

  it("пустые поля строк не дают", () => {
    const card = vcardText({ ...input, phone: null, email: null, address: null, note: null });
    expect(card).not.toContain("TEL");
    expect(card).not.toContain("EMAIL");
    expect(card).not.toContain("ADR");
    expect(card).not.toContain("NOTE");
  });

  it("экранирует точку с запятой и запятую", () => {
    expect(vcardText({ ...input, displayName: "A;B,C" })).toContain("FN:A\;B\\,C");
  });

  it("кончается CRLF", () => {
    expect(vcardText(input).endsWith("END:VCARD\r\n")).toBe(true);
  });
});

describe("имя файла", () => {
  it("латиницей и без знаков", () => {
    expect(shareFileName("Sangita Yoga Studio", "vcf")).toBe("sangita-yoga-studio.vcf");
  });

  it("у имени без латиницы — запасное слово, а не пустое имя", () => {
    expect(shareFileName("Йога", "ics")).toBe("trientes.ics");
  });
});
