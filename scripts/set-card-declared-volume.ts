/**
 * Поставить (или снять) суточный объём торгов, заявленный оператором обмена.
 *
 * Своим чтением мы видим только сделки через книги заявок службы заявок, а
 * обмены идут через цепь мимо них, и объёма сеть не публикует — разбор в
 * `src/lib/coin-card-declared-volume.ts`. Поэтому число называет тот, кто
 * видит обмен изнутри, а карточка подписывает его заявлением.
 *
 * Валюта у каждой строки своя: оператор считает оборот в том, чем
 * расплачивались. Суммы разных валют не складываются и не пересчитываются, а
 * порядок строк — порядок оператора, поэтому флаг повторяемый, а не список
 * через запятую: запятая занята дробной частью («521,58»).
 *
 * Экрана под это нет намеренно: распоряжается им владелец платформы, карточка
 * у монеты посеяна нами и куратора не имеет, а право, за которым стоит одно
 * число у одной карточки, — обещание, а не доступ (правило BE).
 *
 *   npx tsx scripts/set-card-declared-volume.ts --card=taler \
 *     --volume="485 778 521,58 EUR" --volume="75 828 124,91 USDC" \
 *     --volume="22 324 187,25 USDT"
 *   npx tsx scripts/set-card-declared-volume.ts --card=taler --clear
 *   npx tsx scripts/set-card-declared-volume.ts --dump
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import {
  parseDeclaredLegs,
  declaredVolumeView,
  type DeclaredLegsParse,
} from "../src/lib/coin-card-declared-volume";

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return null;
  const eq = hit.indexOf("=");
  return eq === -1 ? "" : hit.slice(eq + 1);
};
/** Повторяемый флаг: строк заявления несколько, и порядок у них свой. */
const flags = (name: string): string[] =>
  args.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(a.indexOf("=") + 1));

const money = (value: number) =>
  value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const REASON: Record<Extract<DeclaredLegsParse, { ok: false }>["reason"], string> = {
  empty: "пусто — нужна хотя бы одна строка «<сумма> <валюта>»",
  no_currency: 'не названа валюта — так: --volume="485 778 521,58 EUR"',
  not_a_number: "сумма не читается числом",
  not_positive: "ноль объёмом не считается: «сделок не было» — утверждение, которое делаем мы сами",
  too_large: "сумма больше сторожа — похоже на промах пальца",
  currency_dup: "эта валюта в заявлении уже есть: две суммы об одном — спор, а не заявление",
  too_many: "валют в заявлении слишком много — проверьте вызов",
};

async function dump() {
  // Пустую колонку отбираем в коде, а не фильтром: у `Json?` в Prisma пустота
  // это два разных значения (`DbNull` и `JsonNull`), а карточек всего десятки.
  const all = await prisma.coinCard.findMany({
    select: { slug: true, symbol: true, declaredVolume: true, declaredVolumeAt: true },
    orderBy: { slug: "asc" },
  });
  const cards = all.filter((c) => c.declaredVolume != null || c.declaredVolumeAt != null);
  if (cards.length === 0) {
    console.log("заявленного объёма нет ни у одной карточки");
    return;
  }
  for (const c of cards) {
    const view = declaredVolumeView(c.declaredVolume, c.declaredVolumeAt);
    if (!view) {
      console.log(`${c.slug.padEnd(16)} негодная запись`);
      continue;
    }
    console.log(
      `${c.slug.padEnd(16)} ${view.legs
        .map((l) => `${money(l.amount)} ${l.currency}`)
        .join("  ·  ")}   заявлено ${view.at.toISOString()}`,
    );
  }
}

async function main() {
  if (flag("dump") !== null) {
    await dump();
    return;
  }
  const slug = flag("card");
  if (!slug) {
    console.error("нужен --card=<slug> (или --dump)");
    process.exitCode = 1;
    return;
  }
  const card = await prisma.coinCard.findUnique({
    where: { slug },
    select: { id: true, slug: true, status: true },
  });
  if (!card) {
    console.error(`карточки ${slug} нет`);
    process.exitCode = 1;
    return;
  }

  if (flag("clear") !== null) {
    await prisma.coinCard.update({
      where: { id: card.id },
      // `DbNull`, а не `null`: Prisma различает «записать JSON null» и
      // «обнулить колонку» — второе нам и нужно.
      data: { declaredVolume: Prisma.DbNull, declaredVolumeAt: null },
    });
    console.log(`${card.slug}: заявленный объём снят`);
    return;
  }

  const raws = flags("volume");
  if (raws.length === 0) {
    console.error('нужен --volume="<сумма> <валюта>" (можно несколько) или --clear');
    process.exitCode = 1;
    return;
  }
  const parsed = parseDeclaredLegs(raws);
  if (!parsed.ok) {
    console.error(`строка ${parsed.at + 1} (${raws[parsed.at] ?? "—"}): ${REASON[parsed.reason]}`);
    process.exitCode = 1;
    return;
  }

  const at = new Date();
  await prisma.coinCard.update({
    where: { id: card.id },
    data: {
      // В базу идёт десятичная запись строкой: число в JSON — двоичная дробь.
      declaredVolume: parsed.legs.map((l) => ({ currency: l.currency, amount: l.text })),
      declaredVolumeAt: at,
    },
  });
  console.log(`${card.slug}: заявленный объём, штамп ${at.toISOString()}`);
  for (const leg of parsed.legs) console.log(`  ${money(leg.amount)} ${leg.currency}`);
  console.log("  суммы разных валют не складываются и в доллары не пересчитываются");
  if (card.status !== "APPROVED") {
    console.log("  внимание: карточка не опубликована — снаружи число не видно");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
