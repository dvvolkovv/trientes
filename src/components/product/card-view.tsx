import Link from "next/link";
import { LineIcon, type LineIconName } from "@/components/icons/line-icon";

/**
 * Карточка позиции в том виде, в каком её видит покупатель в каталоге. Один автор
 * разметки на две двери: публичный каталог `/products` и живой предпросмотр мастера
 * создания (слайс DK). Нарисовать карточку второй раз — это ровно тот дефект, который
 * живой прогон нашёл в BX у двух сборок одной витрины.
 *
 * Без хуков и без `"use client"`: подписи приходят параметрами, потому что каталог —
 * серверная страница на 24 карточки, и делать её клиентской ради предпросмотра в
 * кабинете незачем.
 */
export type ProductCardViewProps = {
  name: string;
  brand?: string | null;
  photoUrl?: string | null;
  icon: LineIconName;
  kindLabel: string;
  categoryLabel: string;
  hasVideo?: boolean;
  videoTitle?: string;
  /** «Производитель: …» — строка целиком, чтобы падеж собирала вызывающая сторона. */
  ownerLine?: string | null;
  href?: string;
  /** Заглушка вместо имени, пока его не набрали: в предпросмотре карточка живая. */
  namePlaceholder?: string;
  /**
   * Средняя оценка покупателей и число голосов (слайс DM). `null` — отзывов нет вовсе,
   * и строки тоже нет: «0,0 ★» объявляло бы измерение, которого не было (правило BD).
   */
  rating?: { average: number; count: number } | null;
  /** «Вариантов: N» (слайс DT): карточки вариантов в каталоге не стоят, модель — стоит. */
  variantsLine?: string | null;
  /**
   * Пометка жизненного цикла (слайс DV): отозванная партия — красным, снято с
   * производства и заменено новой моделью — приглушённо. Три разные вещи и три голоса:
   * отзыв про опасность, прочее — про сведение (правило `LifecycleBanner`).
   */
  lifecycle?: { label: string; loud: boolean } | null;
};

export function ProductCardView({
  name,
  brand,
  photoUrl,
  icon,
  kindLabel,
  categoryLabel,
  hasVideo,
  videoTitle,
  ownerLine,
  href,
  namePlaceholder,
  rating,
  variantsLine,
  lifecycle,
}: ProductCardViewProps) {
  const body = (
    <>
      <div className="aspect-square bg-hairline/30 flex items-center justify-center overflow-hidden">
        {photoUrl ? (
          // Чужих хостов тут не бывает: адрес проверен при записи (isOwnMediaUrl).
          // eslint-disable-next-line @next/next/no-img-element
          // `min-w-0` обязателен: у flex-элемента `min-width` по умолчанию `auto`, то
          // есть фото 2560 px растягивало документ (прокрутка вбок на каталоге), а
          // `overflow-hidden` её только прятало. Поймано измерением в слайсе ER.
          <img src={photoUrl} alt={name} className="h-full w-full min-w-0 object-cover" loading="lazy" />
        ) : (
          // Знак типа позиции вместо эмодзи-коробки: у занятия коробки нет.
          <LineIcon name={icon} className="h-8 w-8 opacity-40" />
        )}
      </div>
      <div className="p-3">
        <div className={`text-sm font-medium leading-tight mb-1 ${name.trim() ? "" : "text-muted"}`}>
          {name.trim() || namePlaceholder || ""}
        </div>
        {brand ? <div className="text-xs text-muted">{brand}</div> : null}
        {lifecycle ? (
          <div className={`mt-1 text-[11px] font-semibold ${lifecycle.loud ? "text-danger" : "text-muted"}`}>
            {lifecycle.label}
          </div>
        ) : null}
        <div className="text-[11px] text-muted mt-2 flex items-center gap-2">
          <span>{kindLabel}</span>
          <span>·</span>
          <span>{categoryLabel}</span>
          {hasVideo ? <span title={videoTitle}><LineIcon name="play" className="h-[14px] w-[14px]" /></span> : null}
        </div>
        {rating ? (
          <div className="text-[11px] text-muted mt-1 num">
            <span className="text-accent" aria-hidden>
              ★
            </span>{" "}
            {rating.average.toFixed(1)} · {rating.count}
          </div>
        ) : null}
        {variantsLine ? <div className="text-[11px] text-muted mt-1">{variantsLine}</div> : null}
        {ownerLine ? <div className="text-[11px] text-accent mt-1">{ownerLine}</div> : null}
      </div>
    </>
  );

  const shell = "border border-hairline rounded-lg overflow-hidden bg-card";
  if (!href) return <div className={shell}>{body}</div>;
  return (
    <Link href={href} className={`${shell} block hover:border-accent transition-colors`}>
      {body}
    </Link>
  );
}
