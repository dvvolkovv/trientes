import Link from "next/link";
import { ADMIN_TILE } from "@/lib/admin-ui";
import { LineIcon, type LineIconName } from "@/components/icons/line-icon";
import { HelpLink } from "@/components/help/help-link";

/** Подпись: не длиннее двух строк и ровно две строки высотой. */
const TILE_LABEL = "mt-1 line-clamp-2 min-h-[2.5em] text-[13px] font-semibold leading-tight";
/** Перечень под подписью: та же мера, свой кегль. */
const TILE_HINT = "mt-0.5 line-clamp-2 min-h-[2.75em] text-[10.5px] leading-snug text-muted";

/**
 * Плитка кабинета предприятия (слайс BM). Вид взят из `ADMIN_TILE` — того же
 * модуля, которым сделаны плитки очередей в AN и который владелец одобрил: вторая
 * копия правил вида разошлась бы с первой.
 *
 * Плитка квадратная, и это важно для телефона: две в ряд дают палец шириной
 * примерно в половину экрана, а не ленту пилюль высотой 28 px, в которую надо
 * попасть («пальцем в слово не попасть», правило AN).
 *
 * Подпись и строка под ней занимают **по две строки всегда** — и это не отступ
 * ради красоты. Содержимое прижато к низу (`justify-between`), поэтому высота
 * нижнего блока задаёт, где окажется подпись: у плитки с коротким перечнем она
 * стояла ниже, у плитки с длинным — выше, и две плитки одного ряда расходились
 * по вертикали. Живой замер 19 декабря: на `/ru/cabinet` восемь разных высот
 * подписи в одной сетке (63…140 px), а у двух плиток предприятия перечень не
 * влезал в квадрат вовсе и обрывался посреди слова (189 px содержимого в
 * 173 px плитки). Отсюда ровно два правила: место под две строки держится
 * всегда, а лишнее обрезается многоточием, а не серединой слова.
 *
 * Запас считается в `em`, а не в пикселях: при текстовом увеличении Safari
 * («Aa») строка растёт вместе со шрифтом, и жёсткая высота оторвалась бы от неё.
 */
export function CabinetTile({
  href,
  icon,
  label,
  value,
  hint,
  badge,
  colorHex,
  helpHref,
  helpLabel,
}: {
  /**
   * Куда ведёт плитка. `null` — не ведёт никуда: модуль включён, а его зависимость не
   * выполнена (слайс GS). Прятать такую плитку нельзя — исчезнувшая читается как поломка
   * (правило BG), поэтому она остаётся на месте и говорит причину строкой подсказки.
   */
  href: string | null;
  /**
   * Имя линейного знака (слайс GU). Не строка-эмодзи: набор закрытый, повтор смысла
   * виден глазом, а знак принимает цвет строки — как у карточки предприятия (CV).
   */
  icon: LineIconName;
  label: string;
  /** Число на плитке. `null` — числа у этой плитки нет (группа, например). */
  value?: number | null;
  /** Строка под подписью: «ещё не заведено», перечисление разделов группы. */
  hint?: string | null;
  /** Жёлтая метка в углу: «2 на модерации», «1 просрочена». */
  badge?: string | null;
  colorHex?: string | null;
  /**
   * Адрес справки «ℹ Что это?» (слайс IE). Значок рисуется **рядом** с плиткой, а не
   * внутри: плитка целиком `<Link>`, и ссылка внутри ссылки невалидна.
   */
  helpHref?: string | null;
  helpLabel?: string;
}) {
  if (!helpHref) return <TileBody {...{ href, icon, label, value, hint, badge, colorHex }} />;
  return (
    <div className="relative">
      <TileBody {...{ href, icon, label, value, hint, badge, colorHex, withHelp: true }} />
      <HelpLink href={helpHref} label={helpLabel ?? "?"} />
    </div>
  );
}

/** Сама плитка. Вынесена, чтобы значок справки стоял рядом с ней, а не внутри ссылки. */
function TileBody({
  href,
  icon,
  label,
  value,
  hint,
  badge,
  colorHex,
  withHelp,
}: {
  href: string | null;
  icon: LineIconName;
  label: string;
  value?: number | null;
  hint?: string | null;
  badge?: string | null;
  colorHex?: string | null;
  /** Рядом стоит значок справки — метке в углу надо подвинуться. */
  withHelp?: true;
}) {
  if (href === null) {
    return (
      <div
        style={colorHex ? { borderColor: colorHex } : undefined}
        className={`${ADMIN_TILE} @container opacity-60`}
        aria-disabled="true"
      >
        <div className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-card-alt text-muted-strong"><LineIcon name={icon} className="h-[19px] w-[19px]" /></div>
        <div className="min-w-0">
          <div className={TILE_LABEL}>{label}</div>
          <div className={TILE_HINT}>{hint}</div>
        </div>
      </div>
    );
  }

  return (
    <Link
      href={href}
      // Цвет из закрытой палитры, не из ввода человека, поэтому он идёт стилем:
      // Tailwind не умеет классов, которых нет при сборке.
      style={colorHex ? { borderColor: colorHex } : undefined}
      className={`${ADMIN_TILE} @container transition-colors hover:border-accent/60`}
    >
      {badge ? (
        <span
          className={`absolute top-3 max-w-[70%] truncate rounded-full bg-accent px-2 py-0.5 text-[10.5px] font-bold text-accent-foreground ${withHelp ? "end-11" : "end-3"}`}
        >
          {badge}
        </span>
      ) : null}
      <div
        style={colorHex ? { backgroundColor: `${colorHex}26` } : undefined}
        className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-card-alt text-muted-strong"
      >
        <LineIcon name={icon} className="h-[19px] w-[19px]" />
      </div>
      <div className="min-w-0">
        {value !== null && value !== undefined ? (
          <div
            className={
              value > 0
                ? "text-[34px] font-bold leading-none tracking-[-0.04em]"
                : "text-[26px] font-semibold leading-none text-muted"
            }
          >
            {value}
          </div>
        ) : null}
        <div className={TILE_LABEL}>{label}</div>
        <div className={TILE_HINT}>{hint}</div>
      </div>
    </Link>
  );
}

/** Сетка плиток: две в ряд на телефоне, шире — больше. Та же, что в очередях. */
export const TILE_GRID = "grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4";