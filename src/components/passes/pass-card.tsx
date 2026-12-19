import Image from "next/image";
import { QrCodeSvg } from "@/components/qr-button";
import { formatPassPeriod, type PassState } from "@/lib/passes/rules";
import type { BrandQr } from "@/lib/brand-qr";

/**
 * Карточка-пропуск (слайс DJ). Просьба владельца дословно: «чтобы QR-код был в виде
 * некой карточки, дизайнерски оформлен, и там будет написана фамилия, имя, тот, кто им
 * владеет, срок — какого числа, какое число, и QR-код».
 *
 * Своего языка оформления не изобретаем: цвета и радиусы — токены темы, пропорция у
 * шапки та же, что у плитки точки (ISO ID-1), шрифт номера — моноширинный `num`, как у
 * всех номеров проекта. Карточка **светлая всегда**: её показывают с экрана телефона у
 * стойки, и QR читатели ждут тёмным на светлом (решение `QrCodeSvg`), а светлый QR на
 * тёмной карточке читался бы вдвое хуже.
 *
 * Состояние печатается словом **и** цветом: срок на карточке — обещание, и «истёк» надо
 * видеть, не вчитываясь (правило CV «закрыто красным, открыто зелёным»).
 */
export type PassCardView = {
  number: number;
  state: PassState;
  companyName: string;
  companyLogoUrl: string | null;
  productName: string;
  holderName: string | null;
  issuedToName: string | null;
  activatedAt: Date | null;
  expiresAt: Date | null;
  totalVisits: number | null;
  visitsLeft: number | null;
  usedVisits: number;
  appliesToName: string | null;
};

const STATE_TONE: Record<PassState, string> = {
  ACTIVE: "bg-[#30b658] text-white",
  ISSUED: "bg-[#304db6] text-white",
  EXPIRED: "bg-[#e55c5c] text-white",
  USED_UP: "bg-[#e55c5c] text-white",
  CANCELLED: "bg-[#4a4a4a] text-white",
};

export function PassCard({
  pass,
  locale,
  qrText,
  brand,
  labels,
}: {
  pass: PassCardView;
  locale: string;
  /** Адрес страницы-предъявителя; нет его — карточка без QR (её смотрит продавец). */
  qrText: string | null;
  /** Фирменный вид кода (слайс HD); нет настройки — обычный чёрный. */
  brand?: BrandQr;
  labels: {
    state: string;
    holder: string;
    period: string;
    visits: string;
    visitsValue: string;
    number: string;
    qrHint: string;
    appliesTo: string;
    noPeriod: string;
  };
}) {
  const period = formatPassPeriod(pass, locale);
  return (
    <div className="mx-auto w-full max-w-[420px] overflow-hidden rounded-[24px] bg-white text-[#161616] shadow-[0_18px_48px_rgba(0,0,0,0.45)]">
      {/* Шапка: кто выпустил и что это. Логотип — тот же, что в карточке предприятия. */}
      <div className="flex items-center gap-3 border-b border-black/10 bg-[#f4f2f6] px-5 py-4">
        {pass.companyLogoUrl ? (
          <Image
            src={pass.companyLogoUrl}
            alt=""
            width={40}
            height={40}
            unoptimized
            className="h-10 w-10 shrink-0 rounded-full object-cover"
          />
        ) : (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#161616] text-[15px] font-bold text-white">
            {pass.companyName.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{pass.companyName}</span>
          <span className="block truncate text-[12px] text-black/55">{pass.productName}</span>
        </span>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${STATE_TONE[pass.state]}`}>
          {labels.state}
        </span>
      </div>

      <div className="px-5 py-5">
        {/* Владелец крупно: карточку сверяют с человеком, который её показывает. */}
        <div className="mb-4">
          <span className="block text-[10px] uppercase tracking-[0.18em] text-black/45">{labels.holder}</span>
          <span className="block truncate text-[19px] font-bold leading-tight">
            {pass.holderName ?? pass.issuedToName ?? "—"}
          </span>
        </div>

        {/* Не сетка в две колонки: живой прогон на 390 px рвал «04.12.2026 — 02.02.2027»
            на две строки. Перенос целыми блоками — сам срок не рвётся никогда. */}
        <div className="mb-4 flex flex-wrap gap-x-7 gap-y-3">
          <div>
            <span className="block text-[10px] uppercase tracking-[0.18em] text-black/45">{labels.period}</span>
            <span className="num block whitespace-nowrap text-[13px] font-semibold leading-tight">
              {period.from ? `${period.from} — ${period.to ?? "∞"}` : labels.noPeriod}
            </span>
          </div>
          <div>
            <span className="block text-[10px] uppercase tracking-[0.18em] text-black/45">{labels.visits}</span>
            <span className="num block text-[13px] font-semibold leading-tight">{labels.visitsValue}</span>
          </div>
        </div>

        {pass.appliesToName ? (
          <p className="mb-4 text-[12px] text-black/60">
            {labels.appliesTo}: <span className="font-semibold">{pass.appliesToName}</span>
          </p>
        ) : null}

        {qrText ? (
          <div className="flex flex-col items-center gap-2 border-t border-black/10 pt-5">
            <QrCodeSvg text={qrText} label={labels.qrHint} size={196} brand={brand} />
            <p className="text-center text-[11px] text-black/55">{labels.qrHint}</p>
          </div>
        ) : null}

        <p className="num mt-4 text-center text-[11px] tracking-[0.2em] text-black/45">
          {labels.number} {pass.number}
        </p>
      </div>
    </div>
  );
}
