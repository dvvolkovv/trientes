/**
 * Коды GS1 GPC и UNSPSC у веток дерева, **сверенные с официальными реестрами** 30.12.2026
 * (просьба владельца: «сделай, как считаешь нужным» после слайса JW).
 *
 * Источники — сами стандарты, а не память и не модель:
 *  - GS1 GPC: публикация «GPC as of November 2026» (id 369) с gpc-api.gs1.org — 45
 *    сегментов, 162 семейства, 937 классов, 5328 бриков;
 *  - UNSPSC: выгрузка браузера ООН ungm.org/Public/UNSPSC/Excel — 13 538 кодов.
 * Снимки лежат в `/home/dv/trientes-artifacts/classification/`, и `--verify` сверяет
 * каждый код ниже с ними: кода нет в реестре — прогон останавливается, ничего не пишет.
 *
 * Правила выбора:
 *  - код ставится там, где у стандарта есть узел ровно про эту ветку; где ветка шире или
 *    уже любого узла (например, «Мясо и рыба» — у GPC это два семейства), поле пустое, и
 *    позиция наследует код раздела (`classificationOf`, слайс JU);
 *  - у вида — брик GPC, только когда он и есть этот вид (смартфоны, пиво, мёд);
 *  - у услуг GPC не бывает (правило JU), только UNSPSC.
 * Уже стоящий код повторный прогон **не трогает** — его мог поправить владелец.
 * Исключение одно и названо: у «Напитков» посев JU поставил UNSPSC сегмента 50000000,
 * теперь там семейство «Beverages» 50200000 (`replace`).
 *
 *   npx tsx scripts/seed-rubric-class-codes.ts --verify   только сверка с реестрами
 *   npx tsx scripts/seed-rubric-class-codes.ts            сверка и запись пустых полей
 */
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/prisma";

type Codes = { gpc?: string; unspsc?: string; replace?: { unspsc?: string } };

const CODES: Record<string, Codes> = {
  // Продукты питания
  food: { gpc: "50000000", unspsc: "50000000" },
  tea: { gpc: "50202700", unspsc: "50201700" },
  "tea-herbal": { gpc: "10000119" },
  coffee: { gpc: "50202600", unspsc: "50201700" },
  "coffee-instant": { gpc: "10000115" },
  cheese: { gpc: "50131800", unspsc: "50131800" },
  dairy: { gpc: "50130000", unspsc: "50130000" },
  "dairy-milk": { gpc: "50131700", unspsc: "50131700" },
  "dairy-yogurt": { gpc: "50132100" },
  "dairy-butter": { gpc: "50131900", unspsc: "50131700" },
  grocery: { gpc: "50220000", unspsc: "50220000" },
  "grocery-grains": { gpc: "50221000", unspsc: "50221100" },
  "grocery-flour": { gpc: "50221000", unspsc: "50221300" },
  "grocery-pasta": { gpc: "50192900", unspsc: "50192900" },
  "grocery-oil": { gpc: "50151500", unspsc: "50150000" },
  sweets: { gpc: "50160000", unspsc: "50160000" },
  "sweets-chocolate": { gpc: "50161800", unspsc: "50161500" },
  "sweets-cookies": { gpc: "50182100", unspsc: "50181900" },
  "sweets-nuts": { gpc: "50101800", unspsc: "50101700" },
  "meat-fish-meat": { gpc: "50240000", unspsc: "50110000" },
  "meat-fish-sausage": { gpc: "50240300", unspsc: "50110000" },
  "meat-fish-fish": { gpc: "50120000", unspsc: "50121500" },
  produce: { gpc: "50370000" },
  "produce-vegetables": { gpc: "50260000", unspsc: "50400000" },
  "produce-fruit": { gpc: "50250000", unspsc: "50300000" },
  "produce-greens": { gpc: "50350000", unspsc: "50400000" },
  "jam-honey": { gpc: "50192400", unspsc: "50192400" },
  "jam-honey-honey": { gpc: "10000213" },
  bakery: { gpc: "50180000", unspsc: "50180000" },
  // Напитки
  "drinks-goods": { gpc: "50200000", unspsc: "50200000", replace: { unspsc: "50000000" } },
  water: { gpc: "10000232", unspsc: "50202301" },
  juice: { gpc: "50202300", unspsc: "50202300" },
  "soft-drinks": { gpc: "50202300", unspsc: "50202300" },
  wine: { gpc: "50202200", unspsc: "50202200" },
  "wine-red": { gpc: "10000276" },
  "wine-white": { gpc: "10000276" },
  "wine-rose": { gpc: "10000276" },
  "wine-sparkling": { gpc: "10000275" },
  beer: { gpc: "10000159", unspsc: "50202200" },
  spirits: { gpc: "10000263", unspsc: "50202200" },
  // Одежда и обувь
  "clothing-goods": { gpc: "67000000", unspsc: "53000000" },
  womenswear: { gpc: "67010000", unspsc: "53100000" },
  menswear: { gpc: "67010000", unspsc: "53100000" },
  kidswear: { gpc: "67010000", unspsc: "53100000" },
  shoes: { gpc: "63010000", unspsc: "53110000" },
  accessories: { gpc: "64010000" },
  "accessories-bags": { gpc: "64010200", unspsc: "53121600" },
  "accessories-jewellery": { gpc: "64010100", unspsc: "54100000" },
  "accessories-watches": { gpc: "64010300", unspsc: "54111500" },
  // Электроника
  phones: { gpc: "66010300", unspsc: "43191500" },
  "phones-smartphones": { gpc: "10001198", unspsc: "43191501" },
  "phones-feature-phones": { unspsc: "43191501" },
  "phones-cases": { gpc: "10007020", unspsc: "43191600" },
  computers: { gpc: "65010000", unspsc: "43210000" },
  "computers-laptops": { gpc: "10001145", unspsc: "43211503" },
  "computers-desktops": { gpc: "10001144", unspsc: "43211507" },
  "computers-tablets": { gpc: "10006276", unspsc: "43211509" },
  "computers-peripherals": { gpc: "65010700", unspsc: "43211600" },
  audio: { gpc: "68010000", unspsc: "52161500" },
  "audio-headphones": { unspsc: "52161514" },
  "audio-speakers": { gpc: "68010400", unspsc: "52161512" },
  "photo-video": { gpc: "68020000", unspsc: "45120000" },
  wearables: { gpc: "10006743", unspsc: "43211511" },
  "smart-home": { gpc: "72020800" },
  appliances: { gpc: "72000000", unspsc: "52140000" },
  // Дом и сад
  "home-garden": { unspsc: "52000000" },
  furniture: { gpc: "75010000", unspsc: "56101500" },
  tableware: { gpc: "73050000", unspsc: "52152000" },
  textiles: { gpc: "75020100", unspsc: "52120000" },
  garden: { gpc: "81000000" },
  lighting: { gpc: "14000000", unspsc: "39110000" },
  // Красота и уход
  "beauty-goods": { gpc: "53000000", unspsc: "53130000" },
  skincare: { gpc: "53131100", unspsc: "53131600" },
  haircare: { gpc: "53141100" },
  fragrance: { gpc: "53161300" },
  makeup: { gpc: "53161000" },
  // Здоровье
  "health-goods": { gpc: "51000000" },
  vitamins: { gpc: "51121600", unspsc: "50500000" },
  "medical-devices": { gpc: "51150000", unspsc: "42000000" },
  orthopedics: { unspsc: "42240000" },
  // Детские товары
  toys: { gpc: "86000000", unspsc: "60141000" },
  "baby-food": { gpc: "50193000", unspsc: "50193000" },
  strollers: { gpc: "71020100" },
  // Спорт и отдых
  "sport-goods": { gpc: "71000000", unspsc: "49000000" },
  "fitness-gear": { gpc: "71010900", unspsc: "49200000" },
  outdoor: { gpc: "74000000", unspsc: "49120000" },
  cycling: { gpc: "71010800", unspsc: "25161500" },
  // Хобби
  needlework: { gpc: "70000000", unspsc: "60120000" },
  instruments: { gpc: "61000000", unspsc: "60130000" },
  collectibles: { unspsc: "49101600" },
  // Книги и канцелярия
  books: { gpc: "60010200", unspsc: "55101500" },
  stationery: { gpc: "62060000", unspsc: "44120000" },
  textbooks: { gpc: "60010200", unspsc: "55101500" },
  // Товары для животных
  pets: { gpc: "10000000", unspsc: "10110000" },
  "pet-food": { gpc: "10110000" },
  "pet-accessories": { gpc: "10101700" },
  "pet-pharmacy": { gpc: "51170000", unspsc: "42121600" },
  // Авто и мото
  "auto-moto": { gpc: "77000000", unspsc: "25170000" },
  "car-parts": { gpc: "77010000" },
  tyres: { gpc: "77012700", unspsc: "25172500" },
  fluids: { gpc: "88000000", unspsc: "15120000" },
  // Строительство и ремонт
  construction: { unspsc: "30000000" },
  tools: { gpc: "80000000", unspsc: "27110000" },
  "building-materials": { gpc: "83010000" },
  plumbing: { gpc: "79010000" },
  electrics: { gpc: "78000000", unspsc: "39120000" },
  // Сельское хозяйство
  seeds: { gpc: "93070100", unspsc: "10150000" },
  fertilisers: { gpc: "10003234", unspsc: "10170000" },
  "farm-machinery": { gpc: "77070000", unspsc: "21100000" },
  // Промышленность и опт
  "raw-materials": { gpc: "98000000" },
  packaging: { unspsc: "24120000" },
  // Цифровые товары
  software: { gpc: "65010400", unspsc: "43230000" },
  "online-courses": { unspsc: "86111500" },
  ebooks: { gpc: "10000925", unspsc: "55111500" },
  // Услуги (GPC у услуг не бывает)
  sport: { unspsc: "91101500" },
  culture: { unspsc: "86130000" },
  dance: { unspsc: "86131602" },
  music: { unspsc: "86131601" },
  drawing: { unspsc: "86131502" },
  education: { unspsc: "86000000" },
  languages: { unspsc: "86111700" },
  programming: { unspsc: "86101601" },
  body: { unspsc: "91101500" },
  kids: { unspsc: "86000000" },
};

const DIR = "/home/dv/trientes-artifacts/classification";

function verify(): boolean {
  const gpc = JSON.parse(readFileSync(`${DIR}/gpc-369-nov2026.json`, "utf8")) as Record<string, [number, string, string]>;
  const unspsc = JSON.parse(readFileSync(`${DIR}/unspsc-ungm-20261230.json`, "utf8")) as Record<string, string>;
  let ok = true;
  for (const [slug, c] of Object.entries(CODES)) {
    if (c.gpc && !gpc[c.gpc]) { console.error(`✗ ${slug}: GPC ${c.gpc} нет в реестре`); ok = false; }
    if (c.unspsc && !unspsc[c.unspsc]) { console.error(`✗ ${slug}: UNSPSC ${c.unspsc} нет в реестре`); ok = false; }
    console.log(`${slug.padEnd(24)} GPC ${c.gpc ?? "—"} ${c.gpc ? gpc[c.gpc]?.[2] ?? "?" : ""} | UNSPSC ${c.unspsc ?? "—"} ${c.unspsc ? unspsc[c.unspsc] ?? "?" : ""}`);
  }
  return ok;
}

async function main() {
  if (!verify()) process.exit(1);
  if (process.argv.includes("--verify")) return;
  let gpcSet = 0;
  let unSet = 0;
  let missing = 0;
  for (const [slug, c] of Object.entries(CODES)) {
    const row = await prisma.rubric.findUnique({ where: { slug }, select: { id: true, branch: true } });
    if (!row) { console.error(`! ветки ${slug} нет`); missing += 1; continue; }
    if (c.gpc && row.branch === "GOODS") {
      const r = await prisma.rubric.updateMany({ where: { id: row.id, gpcCode: null }, data: { gpcCode: c.gpc } });
      gpcSet += r.count;
    }
    if (c.unspsc) {
      const from = c.replace?.unspsc;
      const r = await prisma.rubric.updateMany({
        where: { id: row.id, OR: [{ unspscCode: null }, ...(from ? [{ unspscCode: from }] : [])] },
        data: { unspscCode: c.unspsc },
      });
      unSet += r.count;
    }
  }
  console.log(`записано: GPC ${gpcSet}, UNSPSC ${unSet}; не найдено веток: ${missing}`);
}

main().finally(() => prisma.$disconnect());
