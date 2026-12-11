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
 *   npx tsx scripts/set-card-declared-volume.ts --card=taler \\
 *     --provider-name="Имя провайдера" \\
 *     --provider-logo-src="https://…/logo.png" --provider-url="https://…"
 *   npx tsx scripts/set-card-declared-volume.ts --card=taler --clear
 *   npx tsx scripts/set-card-declared-volume.ts --dump
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import {
  parseDeclaredLegs,
  parseDeclaredProvider,
  declaredVolumeView,
  declaredProviderView,
  type DeclaredLegsParse,
} from "../src/lib/coin-card-declared-volume";

const LOGO_ROOT =
  process.env.COIN_CARD_LOGO_ROOT ?? join(process.cwd(), "public", "uploads", "coin-cards");
/** Растр и только он: `<script>` внутри svg с нашего домена — хранимый XSS. */
const LOGO_TYPES: { ext: string; test: (b: Buffer) => boolean }[] = [
  { ext: "png", test: (b) => b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" },
  { ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    ext: "webp",
    test: (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP",
  },
];

/**
 * Логотип провайдера кладём **к себе**: чужой адрес исчезнет в день, когда его
 * уберут, и унесёт с собой строку (правило BY `isOwnMedia`). Тип читается по
 * первым байтам, а не по заголовку чужой стороны (правило BB).
 */
async function fetchLogo(cardId: string, src: string): Promise<string> {
  const url = new URL(src);
  if (url.protocol !== "https:") throw new Error("логотип берём только по https");
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`логотип не отдан: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 6 * 1024 * 1024) throw new Error("логотип больше 6 МБ");
  const kind = LOGO_TYPES.find((t) => t.test(buf));
  if (!kind) throw new Error("это не png, jpeg или webp");
  const dir = join(LOGO_ROOT, cardId);
  await mkdir(dir, { recursive: true });
  const name = `provider-${randomBytes(8).toString("hex")}.${kind.ext}`;
  await writeFile(join(dir, name), buf);
  return `/uploads/coin-cards/${cardId}/${name}`;
}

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
    select: {
      slug: true,
      symbol: true,
      declaredVolume: true,
      declaredVolumeAt: true,
      declaredVolumeProvider: true,
    },
    orderBy: { slug: "asc" },
  });
  const cards = all.filter(
    (c) => c.declaredVolume != null || c.declaredVolumeAt != null || c.declaredVolumeProvider != null,
  );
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
        .join("  ·  ")}   записано ${view.at.toISOString()}`,
    );
    const provider = declaredProviderView(c.declaredVolumeProvider);
    if (provider) {
      console.log(
        `${" ".repeat(16)} обменивает ${provider.name}${provider.logoUrl ? ` · ${provider.logoUrl}` : ""}`,
      );
    }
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

  // Провайдер ликвидности правится отдельно от чисел: это разные факты и
  // разные дни, и требовать числа ради смены логотипа незачем.
  if (flag("provider-clear") !== null) {
    await prisma.coinCard.update({
      where: { id: card.id },
      data: { declaredVolumeProvider: Prisma.DbNull },
    });
    console.log(`${card.slug}: провайдер ликвидности снят`);
    return;
  }
  const providerName = flag("provider-name");
  if (providerName !== null) {
    const src = flag("provider-logo-src");
    let logoUrl = flag("provider-logo");
    if (src) logoUrl = await fetchLogo(card.id, src);
    const parsed = parseDeclaredProvider({
      name: providerName,
      logoUrl,
      url: flag("provider-url"),
    });
    if (!parsed.ok) {
      console.error(`провайдер не записан (${parsed.reason})`);
      process.exitCode = 1;
      return;
    }
    await prisma.coinCard.update({
      where: { id: card.id },
      data: { declaredVolumeProvider: parsed.provider },
    });
    console.log(
      `${card.slug}: средства обменивает ${parsed.provider.name}` +
        `${parsed.provider.logoUrl ? ` · логотип ${parsed.provider.logoUrl}` : " · логотипа нет"}` +
        `${parsed.provider.url ? ` · ${parsed.provider.url}` : ""}`,
    );
    return;
  }

  const raws = flags("volume");
  if (raws.length === 0) {
    console.error(
      'нужен --volume="<сумма> <валюта>" (можно несколько), --provider-name=…, --clear или --dump',
    );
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
