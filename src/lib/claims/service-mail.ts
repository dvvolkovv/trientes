/**
 * Служебная почта в ящике заявок: отчёты DMARC, отбивки и автоответы.
 *
 * Ящик заявок — **очередь**, а не склад (правило CI). Письмо без доказанного
 * домена остаётся непрочитанным нарочно: мы не умеем ответить тому, чей домен
 * не доказан, и непрочитанное письмо видно человеку. Но у служебной почты
 * человека нет вовсе: агрегатный отчёт DMARC, отбивка почтового сервера и
 * автоответ «меня нет в офисе» заявкой не станут никогда, а копятся — и через
 * месяц упираются в `MAX_FETCH`, вытесняя настоящие письма. Поэтому такое
 * письмо уходит в архив со своей причиной, а не ждёт человека.
 *
 * Правило намеренно узкое: ошибка в сторону «оставить в ящике» стоит одной
 * непрочитанной строки, ошибка в сторону «убрать» — потерянной заявки. По
 * адресу `postmaster@` не судим вовсе: с него пишет живой человек проекта, и
 * это законная заявка.
 */

/** Что известно о письме до разбора подписи. */
export type ServiceMailInput = {
  from: string;
  subject: string | null;
  /** Заголовок `Auto-Submitted` (RFC 3834), как в письме. */
  autoSubmitted: string | null;
  /** Заголовок `Content-Type` письма целиком. */
  contentType: string | null;
};

export type ServiceMailKind = "dmarc_report" | "bounce" | "auto_reply" | "tls_report";

/**
 * Почему письмо служебное — или `null`, если оно обычное.
 *
 * Признаки проверяются от самого надёжного к менее надёжному, и каждый сам по
 * себе достаточен:
 *
 * 1. `Content-Type: multipart/report` — формат отчёта (RFC 6522): отбивка,
 *    квитанция о прочтении, отчёт DMARC или TLS-RPT. Человек такого не пишет.
 * 2. `Auto-Submitted` не `no` (RFC 3834) — письмо отправила программа.
 * 3. Тема агрегатного отчёта DMARC (RFC 7489 §7.2.1.1): `Report domain: …
 *    Submitter: … Report-ID: …`. Проверяются **все три** куска: одного слова
 *    «report» в теме мало — так называется и обычное письмо о проекте.
 * 4. Отбивка от `MAILER-DAEMON`.
 */
export function serviceMailKind(input: ServiceMailInput): ServiceMailKind | null {
  const ct = (input.contentType ?? "").toLowerCase();
  if (ct.includes("multipart/report")) {
    if (ct.includes("report-type=delivery-status")) return "bounce";
    if (ct.includes("report-type=tlsrpt")) return "tls_report";
    if (ct.includes("report-type=disposition-notification")) return "auto_reply";
    return "bounce";
  }

  const auto = (input.autoSubmitted ?? "").trim().toLowerCase();
  if (auto !== "" && auto !== "no") {
    return auto.startsWith("auto-replied") ? "auto_reply" : "dmarc_report";
  }

  const subject = (input.subject ?? "").toLowerCase();
  if (
    subject.includes("report domain:") &&
    subject.includes("submitter:") &&
    subject.includes("report-id:")
  ) {
    return "dmarc_report";
  }

  const from = (input.from ?? "").toLowerCase();
  if (from.includes("mailer-daemon@")) return "bounce";

  return null;
}
