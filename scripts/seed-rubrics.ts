/**
 * Посев справочника рубрик (слайс DX): пять разделов и тринадцать направлений из ТЗ
 * конструктора занятий. Данные платформы, а не чьи-то, поэтому их заводим мы — как
 * таблицу посева карточек монет (слайс V).
 *
 * Идемпотентно по ключу: повторный прогон обновляет содержимое, а не плодит строки.
 * Названия даны по-английски и по-русски; остальные одиннадцать языков показывают
 * английское, как делает загрузчик переводов (правило DX), — допишет их владелец.
 *
 *   npx tsx scripts/seed-rubrics.ts            посев
 *   npx tsx scripts/seed-rubrics.ts --dump     что лежит в справочнике
 */
import { prisma } from "../src/lib/prisma";
import { ensureRubricTcc } from "../src/lib/classification/assign";
import { rubricName, type RubricFormat } from "../src/lib/rubrics/tree";

type Dir = {
  slug: string;
  en: string;
  ru: string;
  nace?: string;
  category: string;
  fields: string[];
  formats: RubricFormat[];
  styles: [string, string, string][];
};

type Section = { slug: string; en: string; ru: string; nace?: string; dirs: Dir[] };

const CLASS_BASE = ["level", "duration", "capacity", "classLanguage"];

const TREE: Section[] = [
  {
    slug: "sport",
    en: "Sport and fitness",
    ru: "Спорт и фитнес",
    nace: "85.51, 93.13",
    dirs: [
      {
        slug: "yoga",
        en: "Yoga",
        ru: "Йога",
        nace: "85.51",
        category: "services",
        fields: ["style", ...CLASS_BASE, "bringWith", "contraindications"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["hatha", "Hatha", "Хатха"],
          ["vinyasa", "Vinyasa", "Виньяса"],
          ["ashtanga", "Ashtanga", "Аштанга"],
          ["yin", "Yin", "Йин"],
          ["kundalini", "Kundalini", "Кундалини"],
        ],
      },
      {
        slug: "fitness",
        en: "Fitness",
        ru: "Фитнес",
        nace: "93.13",
        category: "services",
        fields: [...CLASS_BASE, "bringWith", "contraindications"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["strength", "Strength", "Силовая"],
          ["cardio", "Cardio", "Кардио"],
          ["functional", "Functional", "Функциональная"],
          ["crossfit", "Crossfit", "Кроссфит"],
        ],
      },
      {
        slug: "pilates",
        en: "Pilates",
        ru: "Пилатес",
        nace: "93.13",
        category: "services",
        fields: [...CLASS_BASE, "contraindications"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["mat", "Mat", "Мат"],
          ["reformer", "Reformer", "Реформер"],
        ],
      },
      {
        slug: "boxing",
        en: "Boxing",
        ru: "Бокс",
        nace: "93.12",
        category: "services",
        fields: [...CLASS_BASE, "footwear", "contraindications"],
        formats: ["onsite", "course"],
        styles: [
          ["classic", "Classic", "Классический"],
          ["muay-thai", "Muay Thai", "Тайский"],
          ["kickboxing", "Kickboxing", "Кикбоксинг"],
        ],
      },
      {
        slug: "swimming",
        en: "Swimming",
        ru: "Плавание",
        nace: "93.11",
        category: "services",
        // Плавание онлайн не бывает — ровно тот случай, ради которого справочник хранит
        // допустимые виды (ТЗ).
        fields: ["level", "duration", "poolName", "poolDepth", "swimCapRequired", "ageFrom"],
        formats: ["onsite"],
        styles: [
          ["front-crawl", "Front crawl", "Кроль"],
          ["breaststroke", "Breaststroke", "Брасс"],
          ["kids-swim", "For children", "Для детей"],
        ],
      },
    ],
  },
  {
    slug: "culture",
    en: "Culture and arts",
    ru: "Культура и искусство",
    nace: "85.52",
    dirs: [
      {
        slug: "dance",
        en: "Dance",
        ru: "Танцы",
        nace: "85.52",
        category: "services",
        fields: ["style", ...CLASS_BASE, "partnerNeeded", "footwear"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["salsa", "Salsa", "Сальса"],
          ["bachata", "Bachata", "Бачата"],
          ["hip-hop", "Hip-hop", "Хип-хоп"],
          ["ballet", "Ballet", "Балет"],
          ["tango", "Tango", "Танго"],
        ],
      },
      {
        slug: "music",
        en: "Music",
        ru: "Музыка",
        nace: "85.52",
        category: "services",
        fields: ["level", "duration", "classLanguage"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["guitar", "Guitar", "Гитара"],
          ["piano", "Piano", "Фортепиано"],
          ["drums", "Drums", "Барабаны"],
        ],
      },
      {
        slug: "drawing",
        en: "Drawing and painting",
        ru: "Рисование",
        nace: "85.52",
        category: "services",
        fields: ["level", "duration", "bringWith"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["watercolour", "Watercolour", "Акварель"],
          ["oil", "Oil", "Масло"],
          ["sketching", "Sketching", "Скетчинг"],
        ],
      },
    ],
  },
  {
    slug: "education",
    en: "Education",
    ru: "Обучение",
    nace: "85.59",
    dirs: [
      {
        slug: "languages",
        en: "Languages",
        ru: "Языки",
        nace: "85.59",
        category: "services",
        fields: ["cefrLevel", "teachingLanguage", "duration", "capacity"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["english", "English", "Английский"],
          ["german", "German", "Немецкий"],
          ["czech", "Czech", "Чешский"],
        ],
      },
      {
        slug: "programming",
        en: "Programming",
        ru: "Программирование",
        nace: "85.59",
        category: "services",
        fields: ["level", "duration", "classLanguage", "lessonsCount"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["python", "Python", "Python"],
          ["javascript", "JavaScript", "JavaScript"],
          ["data", "Data", "Данные"],
        ],
      },
    ],
  },
  {
    slug: "body",
    en: "Health and body",
    ru: "Здоровье и тело",
    nace: "96.04",
    dirs: [
      {
        slug: "massage",
        en: "Massage",
        ru: "Массаж",
        nace: "96.04",
        category: "health",
        fields: ["duration", "contraindications"],
        formats: ["onsite"],
        styles: [],
      },
      {
        slug: "meditation",
        en: "Meditation",
        ru: "Медитация",
        nace: "96.04",
        category: "services",
        fields: ["level", "duration", "classLanguage"],
        formats: ["onsite", "online", "course"],
        styles: [
          ["vipassana", "Vipassana", "Випассана"],
          ["breathwork", "Breathwork", "Дыхание"],
        ],
      },
    ],
  },
  {
    slug: "kids",
    en: "Classes for children",
    ru: "Детские занятия",
    nace: "85.51, 85.52",
    dirs: [
      {
        slug: "kids-clubs",
        en: "Clubs and sections",
        ru: "Секции и кружки",
        nace: "85.51",
        category: "services",
        fields: ["ageFrom", "ageTo", "duration", "capacity"],
        formats: ["onsite"],
        styles: [],
      },
    ],
  },
];

async function upsert(
  slug: string,
  level: "SECTION" | "DIRECTION" | "STYLE",
  parentId: string | null,
  names: Record<string, string>,
  extra: {
    naceCode?: string | null;
    categoryKey?: string | null;
    fieldKeys?: string[];
    formats?: string[];
    sortOrder: number;
  },
): Promise<string> {
  const data = {
    level,
    parentId,
    names,
    naceCode: extra.naceCode ?? null,
    categoryKey: extra.categoryKey ?? null,
    fieldKeys: extra.fieldKeys ?? [],
    formats: extra.formats ?? [],
    sortOrder: extra.sortOrder,
  };
  const row = await prisma.rubric.upsert({
    where: { slug },
    // Посев названия не перезатирает молча: имя могли уже поправить в экране владельца.
    update: { ...data, names: undefined },
    create: { slug, ...data },
    select: { id: true },
  });
  // Код TCC выдаётся той же дверью, что экран справочника (слайс JV).
  await ensureRubricTcc(row.id);
  return row.id;
}

async function dump() {
  const rows = await prisma.rubric.findMany({ orderBy: [{ level: "asc" }, { sortOrder: "asc" }] });
  for (const r of rows.filter((x) => x.level === "SECTION")) {
    console.log(`\n${rubricName(r.names as never, "ru")} [${r.slug}]${r.naceCode ? ` · NACE ${r.naceCode}` : ""}`);
    for (const d of rows.filter((x) => x.parentId === r.id)) {
      const styles = rows.filter((x) => x.parentId === d.id);
      console.log(
        `  ${rubricName(d.names as never, "ru")} [${d.slug}] · ${d.categoryKey} · поля ${d.fieldKeys.length} · виды ${d.formats.join("/")} · стилей ${styles.length}`,
      );
    }
  }
  console.log(`\nвсего строк: ${rows.length}`);
}

async function main() {
  if (process.argv.includes("--dump")) {
    await dump();
    return;
  }
  let sections = 0;
  let directions = 0;
  let styles = 0;
  let sortSection = 0;
  for (const section of TREE) {
    sortSection += 10;
    const sectionId = await upsert(section.slug, "SECTION", null, { en: section.en, ru: section.ru }, {
      naceCode: section.nace ?? null,
      sortOrder: sortSection,
    });
    sections += 1;
    let sortDir = 0;
    for (const dir of section.dirs) {
      sortDir += 10;
      const dirId = await upsert(dir.slug, "DIRECTION", sectionId, { en: dir.en, ru: dir.ru }, {
        naceCode: dir.nace ?? null,
        categoryKey: dir.category,
        fieldKeys: dir.fields,
        formats: dir.formats,
        sortOrder: sortDir,
      });
      directions += 1;
      let sortStyle = 0;
      for (const [slug, en, ru] of dir.styles) {
        sortStyle += 10;
        await upsert(`${dir.slug}-${slug}`, "STYLE", dirId, { en, ru }, { sortOrder: sortStyle });
        styles += 1;
      }
    }
  }
  console.log(`rubrics seeded: ${sections} sections, ${directions} directions, ${styles} styles`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
