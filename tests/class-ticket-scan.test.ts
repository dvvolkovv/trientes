import { describe, expect, it } from 'vitest';
import { encodeQr, type QrCode } from '@/lib/qr';
import { decodeQrFrame } from '@/lib/barcode/qr';
import { ATTENDANCE_OPENS_MIN, parseTicketCode } from '@/lib/classes/ticket-scan';
import { canMarkAttendance } from '@/lib/classes/rules';
import { ticketBadge } from '@/lib/classes/payment';

// Сканер билета (слайс HP). Читателя проверяем **нашим же кодировщиком**: символ рисуется
// в пиксели и читается обратно — та же мысль, что «кодировщик штрихкода живёт в тесте»
// (BB-2), только наоборот. Если однажды разойдутся кодировщик и читатель, об этом скажет
// тест, а не человек у двери.

/** Символ как кадр камеры: белое поле в 4 модуля, `scale` пикселей на модуль. */
function frame(q: QrCode, scale = 4): { data: Uint8ClampedArray; width: number; height: number } {
  const side = (q.size + 8) * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < q.size; y += 1) {
    for (let x = 0; x < q.size; x += 1) {
      if (!q.modules[y]![x]) continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const i = (((y + 4) * scale + dy) * side + (x + 4) * scale + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  return { data, width: side, height: side };
}

const TOKEN = 'KQcT1nQhIj8v5-8bq3RkVZ1A2wLx7Ypu';
const LINK = `https://trientes.org/ru/ticket/${TOKEN}`;

describe('кадр камеры → содержимое кода', () => {
  it('читает ссылку билета, нарисованную нашим кодировщиком', () => {
    expect(decodeQrFrame(frame(encodeQr(LINK)))).toBe(LINK);
  });

  it('читает фирменный код уровня H — им рисуются билеты студии (HD)', () => {
    expect(decodeQrFrame(frame(encodeQr(LINK, 'H')))).toBe(LINK);
  });

  it('пустой кадр не даёт кода: молчание честнее догадки', () => {
    const side = 120;
    expect(decodeQrFrame({ data: new Uint8ClampedArray(side * side * 4).fill(255), width: side, height: side })).toBeNull();
  });
});

describe('разбор отсканированного кода', () => {
  const origin = 'https://trientes.org';

  it('берёт токен из нашей ссылки на любом языке', () => {
    expect(parseTicketCode(LINK, origin)).toEqual({ ok: true, token: TOKEN });
    expect(parseTicketCode(`https://trientes.org/ar/ticket/${TOKEN}`, origin)).toEqual({ ok: true, token: TOKEN });
    expect(parseTicketCode(`  ${LINK}  `, origin)).toEqual({ ok: true, token: TOKEN });
  });

  it('принимает голый токен: распечатанный билет бывает обрезан', () => {
    expect(parseTicketCode(TOKEN, origin)).toEqual({ ok: true, token: TOKEN });
  });

  it('логин чужого хоста нашим адресом не считает (правило CP)', () => {
    // Регулярка «начинается на https://trientes.org» прочитала бы это как наш адрес.
    expect(parseTicketCode(`https://trientes.org@evil.example/ru/ticket/${TOKEN}`, origin)).toEqual({
      ok: false,
      reason: 'foreign',
    });
    expect(parseTicketCode(`https://evil.example/ru/ticket/${TOKEN}`, origin)).toEqual({ ok: false, reason: 'foreign' });
  });

  it('чужой код и мусор — «не наш билет», а не токен', () => {
    expect(parseTicketCode('https://example.com/wifi', origin).ok).toBe(false);
    expect(parseTicketCode('WIFI:S=studio;T=WPA;P=secret;;', origin).ok).toBe(false);
    expect(parseTicketCode('', origin).ok).toBe(false);
    // Форма токена закреплена кодировщиком: короткий хвост токеном не является.
    expect(parseTicketCode('https://trientes.org/ru/ticket/short', origin).ok).toBe(false);
    expect(parseTicketCode('javascript:alert(1)', origin).ok).toBe(false);
  });
});

describe('окно отметки прихода', () => {
  const slot = {
    status: 'SCHEDULED' as const,
    startsAt: new Date('2026-12-20T18:00:00Z'),
    capacity: 10,
    bookedSeats: 3,
  };
  const booking = { status: 'BOOKED' as const };

  it('открывается за час до начала: люди приходят заранее (правка DI)', () => {
    expect(ATTENDANCE_OPENS_MIN).toBe(60);
    expect(canMarkAttendance(booking, slot, new Date('2026-12-20T17:45:00Z'))).toBe(true);
    expect(canMarkAttendance(booking, slot, new Date('2026-12-20T17:00:00Z'))).toBe(true);
  });

  it('раньше окна — нет: «пришёл» за три часа это не факт', () => {
    expect(canMarkAttendance(booking, slot, new Date('2026-12-20T15:00:00Z'))).toBe(false);
  });

  it('отменённое не отмечаем вовсе', () => {
    expect(canMarkAttendance({ status: 'CANCELLED' }, slot, new Date('2026-12-20T18:30:00Z'))).toBe(false);
    expect(canMarkAttendance(booking, { ...slot, status: 'CANCELLED' }, new Date('2026-12-20T18:30:00Z'))).toBe(false);
  });
});

describe('цветной статус билета', () => {
  const live = { status: 'SCHEDULED' as const };
  it('оплачено — зелёный, наличные на входе — жёлтый', () => {
    expect(ticketBadge({ status: 'BOOKED', payMethod: 'ONLINE', paidAt: new Date() }, live)).toEqual({
      tone: 'ok',
      key: 'paid',
    });
    expect(ticketBadge({ status: 'BOOKED', payMethod: 'CASH', paidAt: null }, live)).toEqual({
      tone: 'wait',
      key: 'cash',
    });
    expect(ticketBadge({ status: 'BOOKED', payMethod: 'PASS', paidAt: null }, live)).toEqual({ tone: 'ok', key: 'pass' });
  });

  it('способ не назван — билет действителен: денег никто не ждёт', () => {
    expect(ticketBadge({ status: 'BOOKED', payMethod: null, paidAt: null }, live)).toEqual({ tone: 'ok', key: 'active' });
  });

  it('отменённое и прошедшее — серым, и своими словами', () => {
    expect(ticketBadge({ status: 'CANCELLED', payMethod: 'CASH', paidAt: null }, live).key).toBe('cancelled');
    expect(
      ticketBadge({ status: 'CANCELLED', payMethod: 'CASH', paidAt: null, cancelledBySeller: true }, live).key,
    ).toBe('cancelledBySeller');
    expect(ticketBadge({ status: 'BOOKED', payMethod: 'CASH', paidAt: null }, { status: 'CANCELLED' }).key).toBe(
      'cancelledBySeller',
    );
    expect(ticketBadge({ status: 'NO_SHOW', payMethod: 'ONLINE', paidAt: new Date() }, live)).toEqual({
      tone: 'off',
      key: 'noShow',
    });
  });
});
