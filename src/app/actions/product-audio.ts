"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany, passportMembership } from "@/lib/products/editor-company";
import { editKind } from "@/lib/products/rules";
import { logCompanyAction } from "@/lib/company-team/journal";
import { isAdVoice, isAdVoiceStyle } from "@/lib/ads/rules";
import { isAudioChapter, isOwnProductMedia } from "@/lib/products/audio";
import { readAudioState } from "@/lib/products/audio-read";

/**
 * Запись главы аудиоверсии паспорта (слайс DL): наша озвучка или своя запись автора.
 *
 * Дверь к строке одна. Синтез делает маршрут `/api/products/voice` — он возвращает
 * адрес файла и отпечаток текста, — а строку пишет это действие; оно же принимает
 * присланную продавцом запись и снимает её. Два пути к одной строке разошлись бы
 * (правило BI).
 */
type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function gateFor(companyId: string, productId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { error: fail("unauth") as Fail };

  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return { error: fail("forbidden") as Fail };

  // Черновик тоже озвучивается (слайс FX): мастер ставит шаг озвучки до публикации, а
  // `VISIBLE_PRODUCT` требует опубликованного — на нём шаг висел «Собираем главы…»
  // молча (поймано живым прогоном). Право решает `editKind`, как у правки полей.
  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null, suspendedAt: null, mergedIntoId: null },
    select: {
      id: true,
      slug: true,
      name: true,
      language: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      publishedAt: true,
      suspendedAt: true,
      mergedIntoId: true,
      deletedAt: true,
    },
  });
  if (!product) return { error: fail("not_found") as Fail };
  // Дыра, найденная при постройке ED: калитка спрашивала только право на раздел, то есть
  // **любое** залистованное предприятие могло переозвучить чужой хозяйский паспорт.
  // Правило то же, что у правки, а участнику нужен блок «Медиа» — запись и есть медиа.
  const membership = await passportMembership(productId, gate?.id ?? null);
  const kind = editKind(product, gate, membership);
  if (kind === "forbidden" || kind === "revision") return { error: fail("forbidden") as Fail };
  if (kind === "member" && !(membership?.blocks ?? []).includes("media")) {
    return { error: fail("blocks_forbidden") as Fail };
  }
  return { userId, product };
}

export async function setProductAudio(
  companyId: string,
  productId: string,
  input: {
    chapter: string;
    url: string;
    generated: boolean;
    voice?: string;
    style?: string;
    textHash?: string;
    bytes?: number;
  },
) {
  const g = await gateFor(companyId, productId);
  if ("error" in g) return g.error;
  const { userId, product } = g;

  if (!isAudioChapter(input.chapter)) return fail("bad_chapter");
  // Чужой адрес записью паспорта быть не может: он исчезнет в день, когда его уберут, и
  // унесёт с собой главу (приём `isOwnMedia` в BY).
  if (!isOwnProductMedia(input.url, companyId)) return fail("bad_url");

  const generated = input.generated === true;
  const existing = await prisma.productAudio.findUnique({
    where: { productId_chapter: { productId, chapter: input.chapter } },
    select: { generated: true },
  });
  // Своя запись сильнее синтеза (правило BY/BZ): наш голос её не перетирает — убрать
  // её может только сам продавец.
  if (existing && existing.generated === false && generated) return fail("own_recording_kept");

  await prisma.productAudio.upsert({
    where: { productId_chapter: { productId, chapter: input.chapter } },
    create: {
      productId,
      chapter: input.chapter,
      url: input.url,
      generated,
      voice: generated && isAdVoice(input.voice) ? input.voice : null,
      style: generated && isAdVoiceStyle(input.style) ? input.style : null,
      // Отпечаток приходит из ответа маршрута, а не считается заново: посчитанный здесь
      // объявил бы устаревшую запись свежей (находка BZ).
      textHash: generated ? ((input.textHash ?? "").trim().slice(0, 64) || null) : null,
      language: product.language,
      bytes: Number.isFinite(input.bytes) && (input.bytes ?? 0) > 0 ? Math.round(input.bytes!) : null,
      createdById: userId,
    },
    update: {
      url: input.url,
      generated,
      voice: generated && isAdVoice(input.voice) ? input.voice : null,
      style: generated && isAdVoiceStyle(input.style) ? input.style : null,
      textHash: generated ? ((input.textHash ?? "").trim().slice(0, 64) || null) : null,
      language: product.language,
      bytes: Number.isFinite(input.bytes) && (input.bytes ?? 0) > 0 ? Math.round(input.bytes!) : null,
      createdById: userId,
    },
  });

  // Нашу озвучку в журнал пишет **маршрут**: он потратил платный вызов, и по тем же
  // строкам считается суточный потолок. Писать её ещё и здесь значило бы, что тридцать
  // озвучек кончаются на пятнадцатой (поймано живым прогоном). Своя запись продавца
  // вызова не стоит, и её строка своя.
  if (!generated) {
    await logCompanyAction({
      companyId,
      actorUserId: userId,
      action: "PRODUCT_AUDIO_SET",
      subject: `${product.name} · ${input.chapter}`,
    });
  }

  revalidatePath(`/cabinet/companies/${companyId}/products/${productId}`);
  revalidatePath(`/product/${product.slug}`);
  return { ok: true as const };
}

export async function removeProductAudio(companyId: string, productId: string, chapter: string) {
  const g = await gateFor(companyId, productId);
  if ("error" in g) return g.error;
  const { userId, product } = g;
  if (!isAudioChapter(chapter)) return fail("bad_chapter");

  // Строку убираем, файл оставляем: он лежит в публичном корне и мог быть переслан
  // ссылкой. Уборка файлов паспорта — не дело кнопки «убрать главу».
  await prisma.productAudio.deleteMany({ where: { productId, chapter } });
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "PRODUCT_AUDIO_REMOVED",
    subject: `${product.name} · ${chapter}`,
  });

  revalidatePath(`/cabinet/companies/${companyId}/products/${productId}`);
  revalidatePath(`/product/${product.slug}`);
  return { ok: true as const };
}

/**
 * Главы студии для мастера (слайс FX): в мастере паспорт только что создан, а состояние
 * глав собирает сервер (`readAudioState`) — то же, что рисует студию на странице
 * паспорта. Своей сборки глав мастер не заводит: она разошлась бы с первой (урок BX).
 */
export async function loadProductAudio(companyId: string, productId: string) {
  const g = await gateFor(companyId, productId);
  if ("error" in g) return g.error;

  const row = await prisma.product.findFirst({
    where: { id: productId },
    select: {
      name: true, brand: true, description: true, usage: true,
      kind: true, category: true, attributes: true, language: true,
    },
  });
  if (!row) return fail("not_found");

  const states = await readAudioState(productId, row);
  return {
    ok: true as const,
    chapters: states.map((c) => ({
      chapter: c.chapter,
      text: c.text,
      url: c.row?.url ?? null,
      generated: c.row?.generated ?? false,
      voice: c.row?.voice ?? null,
      stale: c.stale,
      bytes: c.row?.bytes ?? null,
    })),
  };
}
