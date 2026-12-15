/**
 * Картинки товара с ИИ: исполнитель задания (слайс GL).
 *
 * Работа идёт **фоном в том же процессе**, а `POST` отвечает сразу: шаги рисования и
 * сверки занимают до минуты, а `proxy_read_timeout` в nginx — 60 с, то есть длинный
 * ответ посетитель увидел бы как 504. Экран опрашивает состояние.
 *
 * Любая осечка — `FAILED` со своим кодом, а не исключение наружу: задание, оставшееся
 * в `RUNNING`, держало бы слот суток молча (его добивает сторож `jobStuck` и прогон
 * воркера).
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { imageSize } from "@/lib/image-size";
import { avatarExtension } from "@/lib/avatar";
import { MAX_PHOTO_BYTES } from "@/lib/products/rules";
import {
  drawImage,
  imageModels,
  planImageTask,
  verifyImage,
  type ImageBytes,
} from "@/lib/products/image-ai";
import {
  draftDir,
  failImageJob,
  finishImageJob,
  photoFilePath,
} from "@/lib/products/image-jobs";
import { IMAGE_PRICE_USD, IMAGE_TEXT_PRICE_USD, priceOf } from "@/lib/products/image-rules";

type JobRow = {
  id: string;
  companyId: string;
  productId: string | null;
  status: string;
  instruction: string;
  prompt: string | null;
  confirmedAt: Date | null;
  sourceUrl: string | null;
  chainRootUrl: string | null;
  parentId: string | null;
  product: { name: string; description: string; language: string } | null;
  parent: { id: string; resultName: string | null } | null;
};

const SELECT = {
  id: true,
  companyId: true,
  productId: true,
  status: true,
  instruction: true,
  prompt: true,
  confirmedAt: true,
  sourceUrl: true,
  chainRootUrl: true,
  parentId: true,
  product: { select: { name: true, description: true, language: true } },
  parent: { select: { id: true, resultName: true } },
} as const;

/** Байты картинки с диска: свой кадр паспорта или черновик предыдущего шага. */
async function loadBytes(path: string): Promise<ImageBytes | null> {
  const bytes = await readFile(path).catch(() => null);
  if (!bytes) return null;
  const ext = avatarExtension(bytes.subarray(0, 16));
  if (!ext) return null;
  const mime = ext === "png" ? "image/png" : ext === "jpg" ? "image/jpeg" : "image/webp";
  return { bytes, ext, mime };
}

async function sourceBytes(job: JobRow): Promise<ImageBytes | null> {
  if (job.parent?.resultName) {
    return loadBytes(join(draftDir(job.parent.id), job.parent.resultName));
  }
  if (job.sourceUrl) {
    const path = photoFilePath(job.sourceUrl, job.companyId);
    if (!path) return null;
    return loadBytes(path);
  }
  return null;
}

async function chainRootBytes(job: JobRow): Promise<ImageBytes | null> {
  if (!job.chainRootUrl) return null;
  const path = photoFilePath(job.chainRootUrl, job.companyId);
  if (!path) return null;
  return loadBytes(path);
}

/**
 * Один проход задания. Зовётся дважды: при заведении и после «Всё равно сделать» —
 * поэтому первым делом смотрит, на каком шаге строка стоит, а не делает разбор заново
 * (второй разбор мог бы вернуть другой промпт, и человек подтвердил бы не то, что
 * прочитал — дословно разбор CC).
 */
export async function runImageJob(jobId: string): Promise<void> {
  try {
    const job = (await prisma.productImageJob.findUnique({
      where: { id: jobId },
      select: SELECT,
    })) as JobRow | null;
    if (!job) return;

    const { textModel, imageModel } = imageModels();
    const locale = job.product?.language ?? "en";
    let spent = IMAGE_TEXT_PRICE_USD;

    let prompt = job.prompt;
    let generate = !job.sourceUrl && !job.parentId;

    if (job.status === "PENDING") {
      const source = await sourceBytes(job);
      if (!source && !generate) {
        await failImageJob(jobId, "source_missing", spent);
        return;
      }
      const plan = await planImageTask({
        instruction: job.instruction,
        productName: job.product?.name ?? "",
        productDescription: job.product?.description ?? null,
        locale,
        source,
      });
      if (!plan.ok) {
        await failImageJob(jobId, plan.reason, spent);
        return;
      }
      if (plan.value.action === "refuse") {
        // Отказ модели слот суток возвращает: ничего не нарисовано (правило счёта).
        await finishImageJob(jobId, {
          status: "REFUSED",
          action: "REFUSE",
          note: plan.value.note,
          textModel,
          priceUsdNumber: priceOf("refused"),
        });
        return;
      }
      prompt = plan.value.prompt;
      generate = plan.value.action === "generate";
      if (plan.value.changesProduct && !job.confirmedAt) {
        await prisma.productImageJob.update({
          where: { id: jobId },
          data: {
            status: "NEEDS_CONFIRM",
            action: generate ? "GENERATE" : "EDIT",
            prompt,
            note: plan.value.note,
            changesProduct: true,
            textModel,
          },
        });
        return;
      }
      await prisma.productImageJob.update({
        where: { id: jobId },
        data: {
          status: "RUNNING",
          action: generate ? "GENERATE" : "EDIT",
          prompt,
          note: plan.value.note,
          changesProduct: plan.value.changesProduct,
          textModel,
        },
      });
    } else if (job.status === "NEEDS_CONFIRM") {
      if (!job.confirmedAt || !prompt) return;
      generate = !job.sourceUrl && !job.parentId;
      await prisma.productImageJob.update({ where: { id: jobId }, data: { status: "RUNNING" } });
    } else {
      // Любое другое состояние трогать нечего: работа идёт или уже закончена.
      return;
    }

    if (!prompt) {
      await failImageJob(jobId, "unreadable", spent);
      return;
    }

    const source = generate ? null : await sourceBytes(job);
    if (!generate && !source) {
      await failImageJob(jobId, "source_missing", spent);
      return;
    }

    const drawn = await drawImage({ prompt, source });
    if (!drawn.ok) {
      await failImageJob(jobId, drawn.reason, spent);
      return;
    }
    spent += IMAGE_PRICE_USD;

    if (drawn.value.bytes.length > MAX_PHOTO_BYTES) {
      // В паспорт такой кадр всё равно не положить: предел загрузки один на обе двери.
      await failImageJob(jobId, "too_large", spent);
      return;
    }

    const name = `${randomBytes(16).toString("hex")}.${drawn.value.ext}`;
    const dir = draftDir(jobId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), drawn.value.bytes);
    const size = imageSize(drawn.value.bytes);

    // Сверка только у правки: у созданной с нуля картинки исходника нет вовсе, и
    // вердикта нет (`null`) — выдать молчание за «товар тот же» нельзя (правило BD).
    let verdict: "INTACT" | "CHANGED" | "UNCLEAR" | null = null;
    let issues: string[] = [];
    if (!generate) {
      const original = (await chainRootBytes(job)) ?? source;
      if (original) {
        const checked = await verifyImage({ original, result: drawn.value, locale });
        verdict = checked.verdict === "intact" ? "INTACT" : checked.verdict === "changed" ? "CHANGED" : "UNCLEAR";
        issues = checked.issues;
        if (!checked.failed) spent += IMAGE_TEXT_PRICE_USD;
      }
    }

    await finishImageJob(jobId, {
      status: "DONE",
      resultName: name,
      resultBytes: drawn.value.bytes.length,
      width: size?.w ?? null,
      height: size?.h ?? null,
      verdict,
      issues: issues.length ? (issues as unknown as never) : undefined,
      imageModel,
      priceUsdNumber: spent,
    });

    await logCompanyAction({
      companyId: job.companyId,
      actorUserId: null,
      action: "PRODUCT_IMAGE_GENERATED",
      subject: job.product?.name ?? job.instruction.slice(0, 80),
    });
  } catch (error) {
    // Ни адреса, ни ключа — только вид беды (решение владельца о журналах).
    console.error("product_image_job_failed", jobId, error instanceof Error ? error.name : "unknown");
    await failImageJob(jobId, "internal", priceOf("reserve")).catch(() => undefined);
  }
}
