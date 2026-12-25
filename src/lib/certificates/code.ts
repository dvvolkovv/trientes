/**
 * Код подарочного сертификата (слайс IU) — тот же алфавит и та же форма `TRN-XXXX-XXXX`,
 * что у кода абонемента DJ: его диктуют по телефону и набирают пальцем. Второго
 * генератора не заводим; в базе — только sha256 и первые знаки для опознания продавцом.
 */
export {
  generateActivationCode as generateCertificateCode,
  normalizeActivationCode as normalizeCertificateCode,
  hashActivationCode as hashCertificateCode,
  activationPrefix as certificatePrefix,
} from "@/lib/passes/code";

function origin(): string {
  return (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");
}

/** Куда ведёт письмо: «Мои сертификаты» с подставленным кодом. */
export function certificateAddUrl(locale: string, code: string): string {
  return `${origin()}/${locale}/cabinet/certificates?code=${encodeURIComponent(code)}`;
}
