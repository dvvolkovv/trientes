/**
 * Где лежат ссылки на материал и как их снять (слайс EK).
 *
 * Медиа читают десятки мест — страница паспорта, карточка каталога, баннер карточки,
 * витрина, превью для соцсетей, фид карты, галерея отзывов, уроки курса, — и фильтр
 * «не показывай скрытое» в каждом означал бы забытую поверхность (ровно тот дефект,
 * который живой прогон BX нашёл у двух сборок одной витрины). Поэтому у скрытия один
 * автор: ссылка **снимается у объекта**, а снимок убранного ложится в жалобу, и возврат
 * получается точный (приём `pendingPayload` в CC).
 *
 * Поиск идёт по тексту JSON (`::text LIKE`): кадры лежат списками объектов, и условие в
 * Prisma пришлось бы писать под каждую форму. Ложного совпадения такой поиск не даёт —
 * имена файлов одной длины (32 hex или `cl-` + 24 hex) и сверяются вместе с каталогом,
 * то есть одно имя не бывает концом другого; окончательно сверяет уже код.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseAdSlides } from "@/lib/ads/rules";
import { insertAt, withoutPath } from "./rights";

export type RemovedRef =
  | { kind: "PRODUCT_PHOTO"; id: string; index: number; entry: unknown }
  | { kind: "PRODUCT_VIDEO"; id: string }
  | {
      kind: "PRODUCT_AUDIO";
      id: string;
      productId: string;
      chapter: string;
      url: string;
      generated: boolean;
      voice: string | null;
      style: string | null;
      textHash: string | null;
      language: string | null;
    }
  | { kind: "REVIEW_PHOTO"; id: string; index: number; entry: unknown }
  | { kind: "MINI_PHOTO"; id: string; index: number; entry: unknown }
  | { kind: "MINI_VIDEO"; id: string }
  | {
      kind: "AD_SLIDE";
      id: string;
      index: number;
      entry: unknown;
      mediaUrl: string;
      mediaKind: string;
      posterUrl: string | null;
      status: string | null;
    }
  | { kind: "AD_AUDIO"; id: string }
  | { kind: "COURSE_VIDEO"; id: string; name: string };

/** Что человек увидит в деле: где именно стоял материал. */
export function refLabelKey(kind: RemovedRef["kind"]): string {
  return `refs.${kind}`;
}

const COURSE_PREFIX = "/course-media/";

function like(path: string): string {
  return `%${path}%`;
}

async function idsByJsonText(table: string, column: string, path: string): Promise<string[]> {
  // Имя таблицы и колонки — наши литералы, а не вход (разворачиваются в код запроса).
  const sql = `SELECT "id" FROM "${table}" WHERE "${column}"::text LIKE $1 LIMIT 200`;
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(sql, like(path));
  return rows.map((r) => r.id);
}

/**
 * Все ссылки на материал. Один и тот же файл бывает в двух объектах (его загрузили
 * однажды), и скрывать надо **все** вхождения: спорен сам материал, а не его место.
 */
export async function findMediaRefs(path: string): Promise<RemovedRef[]> {
  const out: RemovedRef[] = [];

  // --- Паспорт товара: кадры и видео -------------------------------------------
  const productIds = await idsByJsonText("Product", "photos", path);
  if (productIds.length) {
    const rows = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, photos: true },
    });
    for (const row of rows) {
      const { removed } = withoutPath(row.photos, path);
      for (const r of removed) out.push({ kind: "PRODUCT_PHOTO", id: row.id, index: r.index, entry: r.entry });
    }
  }
  const videos = await prisma.product.findMany({ where: { videoUrl: path }, select: { id: true } });
  for (const row of videos) out.push({ kind: "PRODUCT_VIDEO", id: row.id });

  // --- Озвучка паспорта: у строки `url` обязателен, править нечего --------------
  const audios = await prisma.productAudio.findMany({ where: { url: path } });
  for (const row of audios) {
    out.push({
      kind: "PRODUCT_AUDIO",
      id: row.id,
      productId: row.productId,
      chapter: row.chapter,
      url: row.url,
      generated: row.generated,
      voice: row.voice,
      style: row.style,
      textHash: row.textHash,
      language: row.language,
    });
  }

  // --- Фото отзывов -------------------------------------------------------------
  const reviewIds = await idsByJsonText("ProductReview", "photos", path);
  if (reviewIds.length) {
    const rows = await prisma.productReview.findMany({
      where: { id: { in: reviewIds } },
      select: { id: true, photos: true },
    });
    for (const row of rows) {
      const { removed } = withoutPath(row.photos, path);
      for (const r of removed) out.push({ kind: "REVIEW_PHOTO", id: row.id, index: r.index, entry: r.entry });
    }
  }

  // --- Мини-паспорт -------------------------------------------------------------
  const miniIds = await idsByJsonText("MiniPassport", "photos", path);
  if (miniIds.length) {
    const rows = await prisma.miniPassport.findMany({
      where: { id: { in: miniIds } },
      select: { id: true, photos: true },
    });
    for (const row of rows) {
      const { removed } = withoutPath(row.photos, path);
      for (const r of removed) out.push({ kind: "MINI_PHOTO", id: row.id, index: r.index, entry: r.entry });
    }
  }
  const miniVideos = await prisma.miniPassport.findMany({ where: { videoUrl: path }, select: { id: true } });
  for (const row of miniVideos) out.push({ kind: "MINI_VIDEO", id: row.id });

  // --- Кадры рекламы ------------------------------------------------------------
  const adIds = new Set(await idsByJsonText("CompanyAd", "slides", path));
  const byColumn = await prisma.companyAd.findMany({
    where: { OR: [{ mediaUrl: path }, { posterUrl: path }] },
    select: { id: true },
  });
  for (const row of byColumn) adIds.add(row.id);
  if (adIds.size) {
    const rows = await prisma.companyAd.findMany({
      where: { id: { in: [...adIds] } },
      select: { id: true, slides: true, mediaUrl: true, mediaKind: true, posterUrl: true, status: true },
    });
    for (const row of rows) {
      const { removed } = withoutPath(row.slides, path);
      // Обложка выводится из первого кадра (решение CE), и если список кадров негоден,
      // материал всё равно стоит на `mediaUrl` — тогда убираем его как первый кадр.
      const hits = removed.length
        ? removed
        : row.mediaUrl === path
          ? [{ index: 0, entry: { kind: row.mediaKind, url: row.mediaUrl, posterUrl: row.posterUrl } }]
          : [];
      for (const r of hits) {
        out.push({
          kind: "AD_SLIDE",
          id: row.id,
          index: r.index,
          entry: r.entry,
          mediaUrl: row.mediaUrl,
          mediaKind: row.mediaKind,
          posterUrl: row.posterUrl,
          status: row.status,
        });
      }
    }
  }
  const adAudio = await prisma.companyAd.findMany({ where: { audioUrl: path }, select: { id: true } });
  for (const row of adAudio) out.push({ kind: "AD_AUDIO", id: row.id });

  // --- Видео урока: в колонке лежит имя файла, а не путь выдачи ----------------
  if (path.startsWith(COURSE_PREFIX)) {
    const name = path.slice(COURSE_PREFIX.length);
    const lessons = await prisma.courseLesson.findMany({ where: { videoPath: name }, select: { id: true } });
    for (const row of lessons) out.push({ kind: "COURSE_VIDEO", id: row.id, name });
  }

  return out;
}

/** Снять ссылки. Возвращает снимок для возврата — его и пишет жалоба. */
export async function hideMediaRefs(path: string, refs: RemovedRef[]): Promise<void> {
  for (const ref of refs) {
    switch (ref.kind) {
      case "PRODUCT_PHOTO": {
        const row = await prisma.product.findUnique({ where: { id: ref.id }, select: { photos: true } });
        const { kept } = withoutPath(row?.photos, path);
        await prisma.product.update({
          where: { id: ref.id },
          data: { photos: kept as Prisma.InputJsonValue },
        });
        break;
      }
      case "PRODUCT_VIDEO":
        await prisma.product.update({ where: { id: ref.id }, data: { videoUrl: null } });
        break;
      case "PRODUCT_AUDIO":
        await prisma.productAudio.delete({ where: { id: ref.id } }).catch(() => {});
        break;
      case "REVIEW_PHOTO": {
        const row = await prisma.productReview.findUnique({ where: { id: ref.id }, select: { photos: true } });
        const { kept } = withoutPath(row?.photos, path);
        await prisma.productReview.update({
          where: { id: ref.id },
          data: { photos: kept as Prisma.InputJsonValue },
        });
        break;
      }
      case "MINI_PHOTO": {
        const row = await prisma.miniPassport.findUnique({ where: { id: ref.id }, select: { photos: true } });
        const { kept } = withoutPath(row?.photos, path);
        await prisma.miniPassport.update({
          where: { id: ref.id },
          data: { photos: kept as Prisma.InputJsonValue },
        });
        break;
      }
      case "MINI_VIDEO":
        await prisma.miniPassport.update({ where: { id: ref.id }, data: { videoUrl: null } });
        break;
      case "AD_SLIDE": {
        const row = await prisma.companyAd.findUnique({
          where: { id: ref.id },
          select: { slides: true, mediaKind: true, mediaUrl: true, posterUrl: true, status: true },
        });
        if (!row) break;
        const { kept } = withoutPath<{ url?: unknown }>(row.slides, path);
        const parsed = parseAdSlides({
          slides: kept as never,
          mediaUrl: row.mediaUrl,
          mediaKind: row.mediaKind,
          posterUrl: row.posterUrl,
        });
        const left = parsed.ok ? parsed.value.filter((s) => s.url !== path) : [];
        if (left.length === 0) {
          // Показывать материал нечем. Архив, а не удаление: решение обратимо, а
          // обложка в колонках обязательна (`mediaUrl` не бывает пустой).
          await prisma.companyAd.update({
            where: { id: ref.id },
            data: { slides: [] as Prisma.InputJsonValue, status: "ARCHIVED" },
          });
          break;
        }
        await prisma.companyAd.update({
          where: { id: ref.id },
          data: {
            slides: left.map((s) => ({ kind: s.kind, url: s.url, posterUrl: s.posterUrl })) as Prisma.InputJsonValue,
            // Обложка — первый оставшийся кадр: у значения один автор (решение CE).
            mediaKind: left[0].kind === "VIDEO" ? "VIDEO" : "IMAGE",
            mediaUrl: left[0].url,
            posterUrl: left[0].posterUrl,
          },
        });
        break;
      }
      case "AD_AUDIO":
        await prisma.companyAd.update({ where: { id: ref.id }, data: { audioUrl: null } });
        break;
      case "COURSE_VIDEO":
        await prisma.courseLesson.update({ where: { id: ref.id }, data: { videoPath: null } });
        break;
    }
  }
}

/** Возврат ссылок по снимку. Исчезнувший объект пропускаем: возвращать некуда. */
export async function restoreMediaRefs(path: string, refs: RemovedRef[]): Promise<void> {
  for (const ref of refs) {
    try {
      switch (ref.kind) {
        case "PRODUCT_PHOTO": {
          const row = await prisma.product.findUnique({ where: { id: ref.id }, select: { photos: true } });
          if (!row) break;
          const list = Array.isArray(row.photos) ? (row.photos as unknown[]) : [];
          if (list.some((r) => (r as { url?: unknown })?.url === path)) break;
          await prisma.product.update({
            where: { id: ref.id },
            data: { photos: insertAt(list, ref.index, ref.entry) as Prisma.InputJsonValue },
          });
          break;
        }
        case "PRODUCT_VIDEO":
          await prisma.product.update({ where: { id: ref.id }, data: { videoUrl: path } });
          break;
        case "PRODUCT_AUDIO":
          await prisma.productAudio.upsert({
            where: { productId_chapter: { productId: ref.productId, chapter: ref.chapter as never } },
            create: {
              productId: ref.productId,
              chapter: ref.chapter as never,
              url: ref.url,
              generated: ref.generated,
              voice: ref.voice,
              style: ref.style,
              textHash: ref.textHash,
              language: ref.language ?? "en",
            },
            update: { url: ref.url, generated: ref.generated, voice: ref.voice, style: ref.style },
          });
          break;
        case "REVIEW_PHOTO": {
          const row = await prisma.productReview.findUnique({ where: { id: ref.id }, select: { photos: true } });
          if (!row) break;
          const list = Array.isArray(row.photos) ? (row.photos as unknown[]) : [];
          if (list.some((r) => (r as { url?: unknown })?.url === path)) break;
          await prisma.productReview.update({
            where: { id: ref.id },
            data: { photos: insertAt(list, ref.index, ref.entry) as Prisma.InputJsonValue },
          });
          break;
        }
        case "MINI_PHOTO": {
          const row = await prisma.miniPassport.findUnique({ where: { id: ref.id }, select: { photos: true } });
          if (!row) break;
          const list = Array.isArray(row.photos) ? (row.photos as unknown[]) : [];
          if (list.some((r) => (r as { url?: unknown })?.url === path)) break;
          await prisma.miniPassport.update({
            where: { id: ref.id },
            data: { photos: insertAt(list, ref.index, ref.entry) as Prisma.InputJsonValue },
          });
          break;
        }
        case "MINI_VIDEO":
          await prisma.miniPassport.update({ where: { id: ref.id }, data: { videoUrl: path } });
          break;
        case "AD_SLIDE": {
          const row = await prisma.companyAd.findUnique({
            where: { id: ref.id },
            select: { slides: true, status: true },
          });
          if (!row) break;
          const list = Array.isArray(row.slides) ? (row.slides as unknown[]) : [];
          if (list.some((r) => (r as { url?: unknown })?.url === path)) break;
          const slides = insertAt(list, ref.index, ref.entry);
          const first = (slides[0] ?? {}) as { kind?: unknown; url?: unknown; posterUrl?: unknown };
          await prisma.companyAd.update({
            where: { id: ref.id },
            data: {
              slides: slides as Prisma.InputJsonValue,
              mediaKind: first.kind === "VIDEO" ? "VIDEO" : "IMAGE",
              mediaUrl: typeof first.url === "string" ? first.url : ref.mediaUrl,
              posterUrl: typeof first.posterUrl === "string" ? first.posterUrl : null,
              // Архив снят только если в архив его отправили мы.
              ...(row.status === "ARCHIVED" && ref.status && ref.status !== "ARCHIVED"
                ? { status: ref.status as never }
                : {}),
            },
          });
          break;
        }
        case "AD_AUDIO":
          await prisma.companyAd.update({ where: { id: ref.id }, data: { audioUrl: path } });
          break;
        case "COURSE_VIDEO":
          await prisma.courseLesson.update({ where: { id: ref.id }, data: { videoPath: ref.name } });
          break;
      }
    } catch (err) {
      // Объект мог исчезнуть или быть переписан владельцем — это не повод валить возврат
      // остальных ссылок.
      console.error("media ref restore failed", { path, kind: ref.kind, id: ref.id, err });
    }
  }
}
