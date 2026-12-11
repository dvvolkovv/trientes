import { describe, expect, it } from "vitest";
import { serviceMailKind } from "@/lib/claims/service-mail";

const plain = { from: "olga@brand.example", subject: "Это наш проект", autoSubmitted: null, contentType: "text/plain; charset=utf-8" };

describe("служебная почта в ящике заявок", () => {
  it("обычное письмо служебным не считается", () => {
    expect(serviceMailKind(plain)).toBeNull();
  });

  it("письмо с postmaster@ остаётся заявкой: с него пишет человек проекта", () => {
    expect(serviceMailKind({ ...plain, from: "postmaster@brand.example" })).toBeNull();
  });

  it("слово report в теме служебным не делает", () => {
    expect(serviceMailKind({ ...plain, subject: "Our annual report and the passport" })).toBeNull();
  });

  it("агрегатный отчёт DMARC узнаётся по теме RFC 7489", () => {
    expect(
      serviceMailKind({
        from: "noreply-dmarc-support@google.com",
        subject: "Report domain: trientes.org Submitter: google.com Report-ID: 123",
        autoSubmitted: null,
        contentType: "multipart/mixed; boundary=x",
      }),
    ).toBe("dmarc_report");
  });

  it("тема отчёта без Report-ID служебной не считается: проверяются все три куска", () => {
    expect(
      serviceMailKind({ ...plain, subject: "Report domain: trientes.org Submitter: google.com" }),
    ).toBeNull();
  });

  it("Auto-Submitted: auto-generated — машинное письмо", () => {
    expect(serviceMailKind({ ...plain, autoSubmitted: "auto-generated" })).toBe("dmarc_report");
  });

  it("Auto-Submitted: auto-replied — автоответ", () => {
    expect(serviceMailKind({ ...plain, autoSubmitted: "auto-replied" })).toBe("auto_reply");
  });

  it("Auto-Submitted: no письмо не трогает (RFC 3834 так помечает обычное)", () => {
    expect(serviceMailKind({ ...plain, autoSubmitted: "no" })).toBeNull();
  });

  it("отбивка узнаётся по multipart/report", () => {
    expect(
      serviceMailKind({ ...plain, contentType: 'multipart/report; report-type=delivery-status; boundary="b"' }),
    ).toBe("bounce");
  });

  it("отчёт TLS-RPT узнаётся своим видом", () => {
    expect(serviceMailKind({ ...plain, contentType: "multipart/report; report-type=tlsrpt" })).toBe("tls_report");
  });

  it("MAILER-DAEMON — отбивка", () => {
    expect(serviceMailKind({ ...plain, from: "MAILER-DAEMON@mail.example" })).toBe("bounce");
  });

  it("регистр заголовков значения не имеет", () => {
    expect(serviceMailKind({ ...plain, contentType: "MULTIPART/REPORT; REPORT-TYPE=DELIVERY-STATUS" })).toBe("bounce");
  });
});
