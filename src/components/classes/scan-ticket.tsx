"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { scanClassTicket, type ScanTicketResult } from "@/app/actions/class-roster";
import { decodeQrFrame } from "@/lib/barcode/qr";
import { parseTicketCode } from "@/lib/classes/ticket-scan";
import { CameraScanner, useCameraSupported, type ScanDecoder } from "@/components/scan/camera-scanner";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { AcceptCash } from "@/components/classes/accept-cash";
import { MarkAttendance } from "@/components/classes/mark-attendance";
import { LineIcon } from "@/components/icons/line-icon";

/**
 * «Сканировать» у двери (слайс HP).
 *
 * Камера и чтение кадров общие (`CameraScanner`); здесь — то, что принадлежит билету:
 * формат `qr_code` у браузерного читателя, `jsqr` там, где его нет, и **одно**
 * подтверждение вместо двух (у QR своя коррекция ошибок, а токен проверяет сервер).
 *
 * Решение по билету принимает сервер, а не браузер. Здесь код только **просеивается по
 * форме**: случайный QR на стене камера пропускает дальше и продолжает искать, а вот
 * адрес нашего вида с чужого хоста отдаёт серверу — тот ответит словами, что это не наш
 * билет. Иначе человек у двери стоял бы перед замершим сканером и не знал почему.
 */
function ticketShaped(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const parsed = parseTicketCode(text, origin);
  if (parsed.ok || parsed.reason === "foreign") return text;
  return null;
}

const DECODER: ScanDecoder = {
  formats: ["qr_code"],
  fromNative: (raw) => ticketShaped(raw),
  fromFrame: (frame) => {
    const text = decodeQrFrame(frame);
    return text ? ticketShaped(text) : null;
  },
  confirmations: 1,
};

export function ScanTicketButton({ slotId, locale }: { slotId: string; locale: string }) {
  // Слова сканера живут в области кабинета предприятия — он там и работает; состояние
  // оплаты читается из `classes.pay.state.*`, потому что это **один** ответ на карточку
  // покупателя, билет и рабочий лист (решение FZ), и второй копии ему не нужно.
  const t = useTranslations("cabinetClasses");
  const router = useRouter();
  const supported = useCameraSupported();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ScanTicketResult | null>(null);
  const [pending, start] = useTransition();

  // Камеры нет вовсе — кнопки нет вовсе (правило BB-2): отметить приход можно в списке
  // группы, и обещать «нажми и сними» там, где снять нечем, хуже, чем не обещать.
  if (!supported) return null;

  function handle(code: string) {
    setOpen(false);
    start(async () => {
      const r = await scanClassTicket({ slotId, code, locale });
      setResult(r);
      if (r.ok && r.booking.marked) router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <button type="button" className={`${ADMIN_BUTTON} gap-2`} disabled={pending} onClick={() => setOpen(true)}>
        <LineIcon name="camera" className="h-5 w-5" />
        {pending ? t("scan.reading") : t("scan.open")}
      </button>
      {result ? <ScanResult result={result} onAgain={() => setOpen(true)} /> : null}
      {open ? (
        <CameraScanner
          decoder={DECODER}
          labels={{
            title: t("scan.title"),
            hint: t("scan.hint"),
            manual: t("scan.manual"),
            cancel: t("scan.cancel"),
            error: (reason) => t(`scan.camera.${reason}`),
          }}
          frameClassName="w-[76%] max-w-[360px] aspect-square border-2 border-accent/80 rounded-lg shadow-[0_0_0_100vmax_rgba(0,0,0,0.45)]"
          onClose={() => setOpen(false)}
          onCode={handle}
        />
      ) : null}
    </div>
  );
}

/** Что показать после скана. Цвет несёт смысл, но слова стоят рядом всегда. */
function ScanResult({ result, onAgain }: { result: ScanTicketResult; onAgain: () => void }) {
  const t = useTranslations("cabinetClasses");
  const tc = useTranslations("classes");
  // Деньги приняты — крупной суммы и строки «на входе» больше нет: подпись-ложь хуже
  // молчания (правило AI), а чек №N печатает сама кнопка.
  const [paid, setPaid] = useState(false);

  if (!result.ok) {
    const words =
      result.reason === "other_slot"
        ? t("scan.error.other_slot", { day: result.slot.day, time: result.slot.time, product: result.slot.product })
        : t(`scan.error.${result.reason}`);
    return (
      <div className="rounded-[18px] border border-down/40 bg-down/10 p-4">
        <p className="text-[14px] font-semibold text-down">{words}</p>
        <button type="button" className={`${ADMIN_BUTTON_SECONDARY} mt-3`} onClick={onAgain}>
          {t("scan.again")}
        </button>
      </div>
    );
  }

  const b = result.booking;
  const amount = b.amount ? `${b.amount} ${b.currency ?? ""}`.trim() : "";
  // Ждём наличные: крупная сумма и кнопка приёма. После приёма сумма уходит, а кнопка
  // остаётся на месте — она же печатает «чек №N», и снимать её значило бы стереть ответ.
  const cash = b.canCash && b.payState === "awaiting_cash";
  return (
    <div
      className={`rounded-[18px] border p-4 ${
        cash && !paid
          ? "border-accent/50 bg-accent/10"
          : paid || b.marked || b.status === "ATTENDED"
            ? "border-up/40 bg-up/10"
            : "border-hairline bg-card"
      }`}
    >
      <p className="text-[20px] font-bold leading-tight">{b.label}</p>
      <p className="mt-1 text-[13px] text-muted">
        {b.named ? t("scan.namedHint") : t("scan.usernameHint")}
      </p>

      {/* Наличные — крупной суммой (ТЗ, пункт 3 пути тренера): это единственное, что
          защищает от «принял не ту сумму». */}
      {cash ? (
        <>
          {paid ? null : (
            <>
              <p className="num mt-3 text-[30px] font-bold leading-none">{amount}</p>
              <p className="mt-1 text-[13px]">{t("scan.cashDue")}</p>
            </>
          )}
          <div className="mt-3">
            <AcceptCash bookingId={b.bookingId} amountLabel={amount} onPaid={() => setPaid(true)} />
          </div>
        </>
      ) : (
        <p className="mt-2 text-[14px] font-semibold">
          {/* У снятой записи состояние оплаты показывать нельзя: «ваше место
              удерживается» о снятой записи — подпись-ложь (правило AI, поймано живым
              прогоном). Сперва говорим, что с самой записью. */}
          {b.status === "CANCELLED"
            ? t("scan.bookingCancelled")
            : b.status === "NO_SHOW"
              ? t("scan.noShow")
              : b.marked
                ? t("scan.marked", { at: b.markedAt ?? "" })
                : b.status === "ATTENDED"
                  ? t("scan.already", { at: b.markedAt ?? "" })
                  : tc(`pay.state.${b.payState}`, { amount })}
        </p>
      )}

      {/* Абонемент: посещение списано при записи (DJ) — у двери второе не снимаем. */}
      {b.payState === "pass" ? <p className="mt-1 text-[12.5px] text-muted">{t("scan.passHint")}</p> : null}

      {b.canMark ? (
        <div className="mt-3">
          <MarkAttendance bookingId={b.bookingId} current={b.status} />
        </div>
      ) : b.markBlocked === "too_early" ? (
        // Не «нельзя», а почему: окно отметки открывается за час до начала, и это та же
        // фраза, что на странице билета — у неё один автор (правило BQ).
        <p className="mt-2 text-[12.5px] text-muted">{tc("mark.tooEarly")}</p>
      ) : null}

      <button type="button" className={`${ADMIN_BUTTON_SECONDARY} mt-3`} onClick={onAgain}>
        {t("scan.again")}
      </button>
    </div>
  );
}
