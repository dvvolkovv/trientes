/**
 * «Поделиться» и «Сохранить в контакты» (ТЗ от 29.11.2026, § 5).
 *
 * Жалоба владельца: блоки «Реквизиты компании» и «Контакты» нельзя никому
 * переслать. Поэтому здесь собирается **текст**, а не разметка: его берут и
 * системное меню «Поделиться», и буфер обмена, и файл карточки контакта.
 * Доступно любому посетителю без входа — это те же сведения, что уже на
 * странице.
 *
 * Названия полей приходят **готовыми строками** (`labels`): перевод живёт в
 * словарях, а не здесь, иначе пересланный текст был бы английским на русской
 * странице (болезнь, которую закрывала уборка AU).
 */

export type ShareBlock = {
  title: string;
  /** Пары «подпись — значение»; пустые значения отбрасываются вызывающим. */
  rows: [string, string][];
  url: string;
};

/** Текст для меню «Поделиться» и для буфера: заголовок, строки, ссылка. */
export function shareText({ title, rows, url }: ShareBlock): string {
  const body = rows
    .filter(([, value]) => value.trim() !== "")
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
  return [title, body, url].filter((part) => part !== "").join("\n");
}

export type VcardInput = {
  displayName: string;
  legalName: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  /** Подпись «Реквизиты» и сами реквизиты одной строкой примечания. */
  note: string | null;
  url: string;
};

/** Экранирование значения vCard: те же знаки, что в календаре. */
function escapeVcard(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/**
 * Карточка контакта (vCard 3.0) — её понимают и iOS, и Android, и настольная
 * почта. Версия 3.0, а не 4.0, именно поэтому: 4.0 Android до сих пор читает не
 * везде, а нам нужен файл, который откроется у любого, кому его переслали.
 *
 * Адрес кладём **одной строкой** в поле улицы: разобранного на части адреса у
 * предприятия в данных нет (он собирается из полей при одобрении правки, BM), и
 * догадываться, где тут город, а где индекс, значило бы выдумать факт.
 */
export function vcardText(input: VcardInput): string {
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${escapeVcard(input.displayName)}`,
    `N:;${escapeVcard(input.displayName)};;;`,
    `ORG:${escapeVcard(input.legalName ?? input.displayName)}`,
  ];
  if (input.phone) lines.push(`TEL;TYPE=WORK,VOICE:${escapeVcard(input.phone)}`);
  if (input.email) lines.push(`EMAIL;TYPE=WORK,INTERNET:${escapeVcard(input.email)}`);
  if (input.website) lines.push(`URL:${escapeVcard(input.website)}`);
  if (input.address) lines.push(`ADR;TYPE=WORK:;;${escapeVcard(input.address)};;;;`);
  lines.push(`URL;TYPE=TRIENTES:${escapeVcard(input.url)}`);
  if (input.note) lines.push(`NOTE:${escapeVcard(input.note)}`);
  lines.push("END:VCARD");
  return `${lines.join("\r\n")}\r\n`;
}

/** Имя файла: латиницей и без знаков, которые ломают путь у скачивания. */
export function shareFileName(name: string, ext: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "trientes"}.${ext}`;
}
