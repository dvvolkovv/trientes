/**
 * Посев товарной ветки дерева рубрик (слайс JR): разделы › направления › виды из
 * прототипа категорий 29.12. Данные платформы, а не чьи-то, поэтому их заводим мы — как
 * справочник занятий (DX, `scripts/seed-rubrics.ts`).
 *
 * Уровней три, а не пять, как в прототипе: справочник знает «раздел › направление ›
 * вид», и промежуточная ступень («Чай и кофе» между «Продуктами» и «Чаем») сложена в
 * направление. Путь «Продукты питания › Чай › Зелёный» говорит то же самое, а четвёртая
 * колонка уровня у паспорта потребовала бы второй оси привязки.
 *
 * У раздела — группа каталога: паспорт без рубрики с этой группой каталог кладёт в этот
 * же раздел (иначе две плитки «Продукты питания»). У направления — своя группа.
 *
 * Идемпотентно по ключу; названия повторный прогон не затирает (их правит владелец).
 *
 *   npx tsx scripts/seed-goods-rubrics.ts              посев
 *   npx tsx scripts/seed-goods-rubrics.ts --translate  дописать названия на прочие языки
 *   npx tsx scripts/seed-goods-rubrics.ts --dump       что лежит в товарной ветке
 */
import { prisma } from "../src/lib/prisma";
import { ensureRubricTcc } from "../src/lib/classification/assign";
import { SUPPORTED_LOCALES } from "../src/lib/locales";
import { rubricName } from "../src/lib/rubrics/tree";

type Kind = [slug: string, en: string, ru: string];
type Dir = { slug: string; en: string; ru: string; category?: string; kinds?: Kind[] };
type Section = { slug: string; en: string; ru: string; category: string | null; dirs: Dir[] };

const d = (slug: string, en: string, ru: string, kinds: Kind[] = [], category?: string): Dir => ({ slug, en, ru, kinds, category });

const TREE: Section[] = [
  {
    slug: "food", en: "Food", ru: "Продукты питания", category: "food",
    dirs: [
      d("tea", "Tea", "Чай", [["green", "Green", "Зелёный"], ["black", "Black", "Чёрный"], ["oolong", "Oolong", "Улун"], ["herbal", "Herbal blend", "Травяной сбор"], ["puer", "Pu-erh", "Пуэр"]]),
      d("coffee", "Coffee", "Кофе", [["beans", "Whole beans", "Зерновой"], ["ground", "Ground", "Молотый"], ["instant", "Instant", "Растворимый"], ["capsules", "Capsules", "В капсулах"]]),
      d("cheese", "Cheese", "Сыр", [["hard", "Hard", "Твёрдый"], ["soft", "Soft", "Мягкий"], ["blue", "Blue", "С плесенью"]]),
      d("dairy", "Dairy", "Молочные продукты", [["milk", "Milk", "Молоко"], ["yogurt", "Yogurt", "Йогурт"], ["butter", "Butter", "Масло"]]),
      d("grocery", "Grocery", "Бакалея", [["grains", "Grains", "Крупы"], ["flour", "Flour", "Мука"], ["pasta", "Pasta", "Макароны"], ["oil", "Oil", "Растительное масло"]]),
      d("sweets", "Sweets and snacks", "Сладости и снеки", [["chocolate", "Chocolate", "Шоколад"], ["cookies", "Cookies", "Печенье"], ["nuts", "Nuts", "Орехи"]]),
      d("meat-fish", "Meat and fish", "Мясо и рыба", [["meat", "Meat", "Мясо"], ["sausage", "Sausages", "Колбасы"], ["fish", "Fish", "Рыба"]]),
      d("produce", "Fruit and vegetables", "Овощи и фрукты", [["vegetables", "Vegetables", "Овощи"], ["fruit", "Fruit", "Фрукты"], ["greens", "Greens", "Зелень"]]),
      d("jam-honey", "Jam and honey", "Варенье и мёд", [["jam", "Jam", "Варенье"], ["honey", "Honey", "Мёд"]]),
      d("bakery", "Bakery", "Выпечка и хлеб"),
    ],
  },
  {
    slug: "drinks-goods", en: "Drinks", ru: "Напитки", category: "drinks",
    dirs: [
      d("water", "Water", "Вода"),
      d("juice", "Juice", "Соки"),
      d("soft-drinks", "Soft drinks", "Газированные напитки"),
      d("wine", "Wine", "Вино", [["red", "Red", "Красное"], ["white", "White", "Белое"], ["rose", "Rosé", "Розовое"], ["sparkling", "Sparkling", "Игристое"]]),
      d("beer", "Beer", "Пиво"),
      d("spirits", "Spirits", "Крепкий алкоголь"),
    ],
  },
  {
    slug: "clothing-goods", en: "Clothing and shoes", ru: "Одежда и обувь", category: "clothing",
    dirs: [
      d("womenswear", "Women's clothing", "Женская одежда"),
      d("menswear", "Men's clothing", "Мужская одежда"),
      d("kidswear", "Children's clothing", "Детская одежда"),
      d("shoes", "Shoes", "Обувь"),
      d("accessories", "Accessories", "Аксессуары", [["bags", "Bags", "Сумки"], ["jewellery", "Jewellery", "Украшения"], ["watches", "Watches", "Часы"]]),
    ],
  },
  {
    slug: "electronics-goods", en: "Electronics", ru: "Электроника", category: "electronics",
    dirs: [
      d("phones", "Phones", "Телефоны", [["smartphones", "Smartphones", "Смартфоны"], ["feature-phones", "Feature phones", "Кнопочные"], ["cases", "Cases and screen protectors", "Чехлы и плёнки"]]),
      d("computers", "Computers", "Компьютеры", [["laptops", "Laptops", "Ноутбуки"], ["desktops", "Desktops", "Настольные"], ["tablets", "Tablets", "Планшеты"], ["peripherals", "Peripherals", "Периферия"]]),
      d("audio", "Audio", "Аудио", [["headphones", "Headphones", "Наушники"], ["speakers", "Speakers", "Колонки"]]),
      d("photo-video", "Photo and video", "Фото и видео"),
      d("wearables", "Wearables", "Носимые устройства"),
      d("smart-home", "Smart home", "Умный дом"),
      d("appliances", "Household appliances", "Бытовая техника"),
    ],
  },
  {
    slug: "home-garden", en: "Home and garden", ru: "Дом и сад", category: "home",
    dirs: [
      d("furniture", "Furniture", "Мебель"),
      d("tableware", "Tableware", "Посуда"),
      d("textiles", "Home textiles", "Текстиль"),
      d("garden", "Garden", "Сад и огород"),
      d("lighting", "Lighting", "Освещение"),
      d("household", "Household goods", "Хозяйственные товары"),
    ],
  },
  {
    slug: "beauty-goods", en: "Beauty and care", ru: "Красота и уход", category: "beauty",
    dirs: [d("skincare", "Skin care", "Уход за кожей"), d("haircare", "Hair care", "Волосы"), d("fragrance", "Fragrance", "Парфюмерия"), d("makeup", "Make-up", "Макияж")],
  },
  {
    slug: "health-goods", en: "Health", ru: "Здоровье", category: "health",
    dirs: [d("vitamins", "Vitamins and supplements", "Витамины и добавки"), d("medical-devices", "Medical devices", "Медтехника"), d("orthopedics", "Orthopaedics", "Ортопедия")],
  },
  {
    slug: "kids-goods", en: "Children's goods", ru: "Детские товары", category: null,
    dirs: [d("toys", "Toys", "Игрушки", [], "other"), d("baby-food", "Baby food", "Детское питание", [], "food"), d("strollers", "Strollers and car seats", "Коляски и автокресла", [], "other")],
  },
  {
    slug: "sport-goods", en: "Sport and leisure", ru: "Спорт и отдых", category: null,
    dirs: [
      d("fitness-gear", "Fitness equipment", "Тренажёры и инвентарь", [], "other"),
      d("yoga-gear", "Yoga gear", "Товары для йоги", [["mats", "Mats", "Коврики"], ["blocks-straps", "Blocks and straps", "Блоки и ремни"]], "other"),
      d("outdoor", "Outdoor and camping", "Туризм", [], "other"),
      d("cycling", "Cycling", "Велоспорт", [], "other"),
    ],
  },
  {
    slug: "hobby", en: "Hobbies and crafts", ru: "Хобби и творчество", category: null,
    dirs: [d("needlework", "Needlework", "Рукоделие", [], "other"), d("instruments", "Musical instruments", "Музыкальные инструменты", [], "other"), d("collectibles", "Collectibles", "Коллекционирование", [], "other")],
  },
  {
    slug: "books-stationery", en: "Books and stationery", ru: "Книги и канцелярия", category: null,
    dirs: [d("books", "Books", "Книги", [], "other"), d("stationery", "Stationery", "Канцелярия", [], "other"), d("textbooks", "Textbooks", "Учебники", [], "other")],
  },
  {
    slug: "pets", en: "Pet supplies", ru: "Зоотовары", category: null,
    dirs: [d("pet-food", "Pet food", "Корм", [], "other"), d("pet-accessories", "Pet accessories", "Аксессуары для животных", [], "other"), d("pet-pharmacy", "Veterinary products", "Ветаптека", [], "health")],
  },
  {
    slug: "auto-moto", en: "Car and motorbike", ru: "Авто и мото", category: "auto",
    dirs: [d("car-parts", "Spare parts", "Запчасти"), d("tyres", "Tyres", "Шины"), d("fluids", "Oils and fluids", "Масла и жидкости")],
  },
  {
    slug: "construction", en: "Building and repair", ru: "Стройка и ремонт", category: "materials",
    dirs: [d("tools", "Tools", "Инструмент"), d("building-materials", "Building materials", "Материалы"), d("plumbing", "Plumbing", "Сантехника"), d("electrics", "Electrics", "Электрика")],
  },
  {
    slug: "agro", en: "Agriculture", ru: "Сельское хозяйство", category: "agriculture",
    dirs: [d("seeds", "Seeds", "Семена"), d("fertilisers", "Fertilisers", "Удобрения"), d("farm-machinery", "Farm machinery", "Техника")],
  },
  {
    slug: "industrial-goods", en: "Industry and wholesale", ru: "Промышленность и опт", category: "industrial",
    dirs: [d("equipment", "Equipment", "Оборудование"), d("raw-materials", "Raw materials", "Сырьё"), d("packaging", "Packaging", "Упаковка")],
  },
  {
    slug: "digital-goods", en: "Digital goods", ru: "Цифровые товары", category: null,
    dirs: [d("software", "Software", "Программы", [], "electronics"), d("online-courses", "Online courses", "Курсы", [], "other"), d("ebooks", "E-books", "Электронные книги", [], "other")],
  },
];

/**
 * Коды GS1 GPC и UNSPSC (слайс JU) — **только сверенные по открытому источнику**
 * 30.12.2026: сегмент «Food/Beverage/Tobacco» 50000000 у обоих стандартов и семейство
 * «Beverages» 50200000 у GPC. Прочие разделы кодов не получают: вписанный по памяти код
 * был бы нашим утверждением о чужом стандарте; их вписывает владелец в справочнике.
 * Уже стоящий код повторный прогон не трогает. Остальные ветки получили коды, сверенные
 * с полными реестрами, — `scripts/seed-rubric-class-codes.ts` (30.12.2026).
 */
const VERIFIED_CODES: Record<string, { gpc?: string; unspsc?: string }> = {
  food: { gpc: "50000000", unspsc: "50000000" },
  "drinks-goods": { gpc: "50200000", unspsc: "50200000" },
};

async function seedCodes(id: string, slug: string) {
  const c = VERIFIED_CODES[slug];
  if (!c) return;
  if (c.gpc) await prisma.rubric.updateMany({ where: { id, gpcCode: null }, data: { gpcCode: c.gpc } });
  if (c.unspsc) await prisma.rubric.updateMany({ where: { id, unspscCode: null }, data: { unspscCode: c.unspsc } });
}

async function upsert(
  slug: string,
  level: "SECTION" | "DIRECTION" | "STYLE",
  parentId: string | null,
  names: Record<string, string>,
  categoryKey: string | null,
  sortOrder: number,
): Promise<string> {
  const existing = await prisma.rubric.findUnique({ where: { slug }, select: { id: true, branch: true } });
  // Ключ занят услугой — это ошибка посева, а не повод переписать чужую ветку молча.
  if (existing && existing.branch !== "GOODS") throw new Error(`slug ${slug} is taken by the services branch`);
  const data = { level, branch: "GOODS" as const, parentId, categoryKey, fieldKeys: [], formats: [], sortOrder };
  const row = await prisma.rubric.upsert({
    where: { slug },
    update: data,
    create: { slug, names, ...data },
    select: { id: true },
  });
  // Код TCC выдаётся той же дверью, что экран справочника (слайс JV).
  await ensureRubricTcc(row.id);
  return row.id;
}

async function seed() {
  let sections = 0;
  let directions = 0;
  let kinds = 0;
  let sortSection = 1000;
  for (const section of TREE) {
    sortSection += 10;
    const sectionId = await upsert(section.slug, "SECTION", null, { en: section.en, ru: section.ru }, section.category, sortSection);
    await seedCodes(sectionId, section.slug);
    sections += 1;
    let sortDir = 0;
    for (const dir of section.dirs) {
      sortDir += 10;
      const category = dir.category ?? section.category ?? "other";
      const dirId = await upsert(dir.slug, "DIRECTION", sectionId, { en: dir.en, ru: dir.ru }, category, sortDir);
      directions += 1;
      let sortKind = 0;
      for (const [slug, en, ru] of dir.kinds ?? []) {
        sortKind += 10;
        await upsert(`${dir.slug}-${slug}`, "STYLE", dirId, { en, ru }, null, sortKind);
        kinds += 1;
      }
    }
  }
  console.log(`goods rubrics seeded: ${sections} sections, ${directions} directions, ${kinds} kinds`);
}

/**
 * Названия на прочие языки — машинным переводом, одним запросом на язык. Уже стоящее
 * имя не трогаем (его мог поправить владелец), английское остаётся основой (DX).
 */
async function translate() {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY is not set");
  const rows = await prisma.rubric.findMany({ where: { branch: "GOODS" }, select: { id: true, slug: true, names: true } });
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === "en" || locale === "ru") continue;
    const todo = rows.filter((r) => !(r.names as Record<string, string>)[locale]);
    if (!todo.length) continue;
    const source = Object.fromEntries(todo.map((r) => [r.slug, (r.names as Record<string, string>).en]));
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        model: process.env.TRANSLATE_MODEL ?? "gpt-5.1",
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: `Translate shop catalogue category names from English into the language with BCP-47 tag "${locale}". These are short labels of a product catalogue (like Amazon or eBay categories): use the word a shop in that market would use, sentence case, no trailing punctuation. Return a JSON object with the same keys.`,
          },
          { role: "user", content: JSON.stringify(source) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`${locale}: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { choices: { message: { content: string } }[] };
    const out = JSON.parse(body.choices[0].message.content) as Record<string, unknown>;
    let wrote = 0;
    for (const r of todo) {
      const v = out[r.slug];
      if (typeof v !== "string" || !v.trim() || v.trim().length > 80) continue;
      const names = { ...(r.names as Record<string, string>), [locale]: v.trim() };
      await prisma.rubric.update({ where: { id: r.id }, data: { names } });
      r.names = names;
      wrote += 1;
    }
    console.log(`${locale}: ${wrote}/${todo.length}`);
  }
}

async function dump() {
  const rows = await prisma.rubric.findMany({ where: { branch: "GOODS" }, orderBy: [{ level: "asc" }, { sortOrder: "asc" }] });
  for (const r of rows.filter((x) => x.level === "SECTION")) {
    console.log(`\n${rubricName(r.names as never, "ru")} [${r.slug}] · ${r.categoryKey ?? "—"}`);
    for (const dir of rows.filter((x) => x.parentId === r.id)) {
      const kinds = rows.filter((x) => x.parentId === dir.id);
      console.log(`  ${rubricName(dir.names as never, "ru")} [${dir.slug}] · ${dir.categoryKey} · видов ${kinds.length}`);
    }
  }
  console.log(`\nвсего строк: ${rows.length}`);
}

async function main() {
  if (process.argv.includes("--dump")) return dump();
  if (process.argv.includes("--translate")) return translate();
  await seed();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
