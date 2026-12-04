import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { readAdPlaceFocus } from "@/lib/company-card/ad-page";
import { readSpecialistFocus } from "@/lib/specialists/focus";
import { readMiniFocus } from "@/lib/mini/focus";
import { parseSkillFilter } from "@/lib/specialists/directory";
import { LIVE_CARD_COMPANY, PUBLIC_COMPANY } from "@/lib/company-visibility";
import { parseCoinSelector, parsePointId } from "@/lib/crypto-map";
import { getAcceptanceArea } from "@/lib/coin-card-acceptance";
import { VISIBLE_PRODUCT } from "@/lib/products/read";
import { readProductOffers } from "@/lib/products/offers-read";
import type { MapArea, MapFocus } from "@/lib/map-start";
import { CryptoMapSection } from "@/components/coin-detail/crypto-map-section";
import { companyScreenHref } from "@/lib/company-screens";

// Фид точек считается на запрос: одобренная точка должна появляться сразу.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "cryptoMap" });
  // Страница — срез фида по выбранной монете, самостоятельной ценности для
  // индекса у неё нет; канонический адрес остаётся у карточки монеты.
  return { title: t("title"), robots: { index: false, follow: true } };
}

/**
 * Точка, ради которой карту открыли. Видимость решается ровно теми же
 * правилами, что и в фиде: снятую с витрины или ждущую модерации точку адрес
 * не показывает, сколько бы её id ни знали. Не нашлась — карта открывается как
 * прежде, монетой: это честнее, чем 404 на ссылку, которая вчера работала.
 */
async function resolveFocus(raw: string | undefined): Promise<MapFocus | null> {
  const pointId = parsePointId(raw);
  if (!pointId) return null;
  const point = await prisma.companyPoint.findFirst({
    where: {
      id: pointId,
      status: "APPROVED",
      deletedAt: null,
      suspendedAt: null,
      company: { ...PUBLIC_COMPANY },
    },
    select: { id: true, lat: true, lon: true },
  });
  if (!point || point.lat === null || point.lon === null) return null;
  return { id: `company/${point.id}`, lat: point.lat, lon: point.lon };
}

/**
 * Откуда пришли на карту: `?from=<id предприятия>` (ТЗ от 29.11.2026, § 4).
 *
 * Жалоба владельца: из криптонавигатора нельзя вернуться назад. Возврат
 * читается **с сервера**, а не из адреса в браузере: имя предприятия в кнопке
 * должно быть настоящим, а ссылка — вести в живую карточку. Неизвестное,
 * снятое надзором или неодобренное предприятие кнопки не даёт.
 */
async function resolveBackTo(
  raw: string | undefined,
  locale: string,
): Promise<{ href: string; label: string } | null> {
  if (!raw || !/^[a-z0-9]{10,40}$/i.test(raw)) return null;
  const company = await prisma.company.findFirst({
    where: { id: raw, ...PUBLIC_COMPANY },
    select: { id: true, displayName: true },
  });
  if (!company) return null;
  const href = companyScreenHref("card", { locale, companyId: company.id, mapPointId: null });
  return href ? { href, label: company.displayName } : null;
}

/** Координата из адреса: «широта,долгота» и ничего больше. */
function parseAt(raw: string | undefined): MapFocus | null {
  if (!raw) return null;
  const [a, b] = raw.split(",", 2);
  const lat = Number(a);
  const lon = Number(b);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (lat === 0 && lon === 0) return null;
  return { id: "", lat, lon };
}

/**
 * Где эту монету принимают — и, значит, с чего карта открывается, когда места
 * в адресе не названо.
 *
 * Фид точек приходит по кадру карты, а карта без подсказки встаёт под ногами у
 * человека (иначе — Мадрид). У карточки монеты точек единицы, и почти
 * наверняка не в этом городе: кнопка «Открыть на карте» показывала пустую
 * Испанию и чужие крипто-точки, а единственный магазин, названный на карточке
 * строкой выше, в ответ фида не попадал вовсе.
 *
 * Считается на запрос, а не кладётся в адрес ссылкой: пересланная ссылка
 * `?coin=card:<id>` обязана вести к точкам и завтра, когда точки переедут,
 * прибавятся или исчезнут.
 *
 * Только для карточки: у монеты каталога точки берутся из зеркала BTC Map и
 * рассыпаны по всему миру — там «где я» и есть правильный первый кадр.
 */
async function resolveArea(selector: ReturnType<typeof parseCoinSelector>): Promise<MapArea | null> {
  if (selector.kind !== "card" || !selector.cardId) return null;
  try {
    return await getAcceptanceArea(selector.cardId);
  } catch {
    // Сбой чтения — карта просто открывается как прежде, а не падает.
    return null;
  }
}

/** Прямоугольник полок с товаром: то же число, что считает раздел «где взять». */
async function resolveProductArea(slug: string): Promise<MapArea | null> {
  try {
    const product = await prisma.product.findFirst({
      // Правило видимости одно: черновик наружу не идёт, и прямоугольник его полок
      // камеру карты не наводит (слайс DH).
      where: { slug, ...VISIBLE_PRODUCT },
      select: { id: true },
    });
    if (!product) return null;
    const { area } = await readProductOffers(product.id);
    return area;
  } catch {
    // Сбой чтения — карта просто открывается как прежде, а не падает.
    return null;
  }
}

/**
 * Полноэкранный навигатор. До слайса F карта жила только секцией внутри
 * страницы монеты, но кнопка «открыть на карте» с карточки должна вести по
 * ссылке, которую можно переслать: /{locale}/crypto-map?coin=card:<id>.
 * Строка «где именно» называет ещё и место: `&point=<id>` открывает карту на
 * этой точке с раскрытой карточкой.
 */
export default async function CryptoMapPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    coin?: string;
    point?: string;
    product?: string;
    at?: string;
    ad?: string;
    pro?: string;
    mini?: string;
    skill?: string;
    from?: string;
  }>;
}) {
  const { locale } = await params;
  const { coin, point, product, at, ad, pro, mini, skill, from } = await searchParams;
  setRequestLocale(locale);

  const selector = parseCoinSelector(coin);
  let coinId = "bitcoin";
  let symbol = "btc";
  let coinName = "Bitcoin";

  if (selector.kind === "card") {
    const card = selector.cardId
      ? await prisma.coinCard.findFirst({
          where: { id: selector.cardId, status: "APPROVED", ...LIVE_CARD_COMPANY },
          select: { id: true, name: true, symbol: true },
        })
      : null;
    // Неизвестная или неодобренная карточка не подменяется биткоином молча:
    // фильтр остаётся карточным и карта честно покажет пусто.
    coinId = `card:${selector.cardId}`;
    symbol = card?.symbol ?? "";
    coinName = card?.name ?? "";
  } else {
    const c = await prisma.coin.findFirst({
      where: { OR: [{ id: selector.coinId }, { slug: selector.coinId }] },
      select: { id: true, name: true, symbol: true },
    });
    if (c) {
      coinId = c.id;
      symbol = c.symbol;
      coinName = c.name;
    }
  }

  // Названное место важнее области: в него и зовёт ссылка «где именно».
  // `?ad=<id>` — место рекламного материала (слайс BZ). Строки в фиде у объекта
  // рекламы нет (он не точка приёма), поэтому карточке открываться нечему — но
  // знак предприятия на месте стоит, иначе карта встаёт на пустом поле.
  // `?ad=<id>` — место рекламного материала со знаком предприятия на нём;
  // `?at=` остаётся запасным путём для прежних ссылок, но отметки у него нет.
  // `?pro=<имя-входа>` — специалист (слайс DB): строки в фиде точек у него нет
  // (зона выезда, а не адрес), поэтому карточке открываться нечему, но знак на
  // месте стоит — иначе карта встаёт на пустом поле.
  const focus =
    (await resolveFocus(point)) ??
    (ad ? await readAdPlaceFocus(ad, locale) : null) ??
    (pro ? await readSpecialistFocus(pro, locale) : null) ??
    // `?mini=<id>` — зона мини-паспорта (слайс DN): та же причина, что у специалиста —
    // строки в фиде точек у объявления нет, но знак на месте стоять обязан.
    (mini ? await readMiniFocus(mini, locale) : null) ??
    parseAt(at);
  // Фильтр по товару (слайс BC): карта садится на полки, где он лежит, а не под ноги
  // нажавшему — единственный магазин может оказаться в другой стране.
  const productArea = product ? await resolveProductArea(product) : null;
  const backTo = await resolveBackTo(from, locale);
  // Отбор специалистов по профессии (слайс DC): каталог ведёт сюда той же
  // строкой. Отбор назван над картой словами — молчаливый отбор читался бы как
  // «тут всего один сантехник», а не «показан только этот вид работ».
  const proSkill = parseSkillFilter(skill);
  const t = await getTranslations({ locale });
  return (
    <main className="max-w-[1600px] mx-auto px-4 md:px-12 xl:px-20 py-8 space-y-6">
      {proSkill && (
        <div className="flex flex-wrap items-center gap-3 rounded-[18px] border border-hairline bg-card px-4 py-3">
          <span className="text-[13px] font-semibold">
            {t("proDirectory.mapFilter", { skill: t(`specialist.skill.${proSkill}`) })}
          </span>
          <Link href={`/${locale}/crypto-map`} className="text-[12.5px] font-semibold text-accent underline">
            {t("proDirectory.mapFilterClear")}
          </Link>
        </div>
      )}
      <CryptoMapSection
        coinId={coinId}
        symbol={symbol}
        coinName={coinName}
        focus={focus}
        area={focus ? null : (productArea ?? (await resolveArea(selector)))}
        productSlug={product ?? null}
        proSkill={proSkill}
        backTo={backTo}
      />
    </main>
  );
}
