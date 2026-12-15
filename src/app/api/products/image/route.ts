import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { imageAiEnabled, imageModels } from "@/lib/products/image-ai";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { createImageJob, imageGate, imageUsage } from "@/lib/products/image-jobs";
import { runImageJob } from "@/lib/products/image-run";
import { isOwnCompanyPhoto, parseInstruction } from "@/lib/products/image-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Завести задание на картинку товара (слайс GL).
 *
 * Отвечает **сразу** номером задания, работа идёт фоном: шаги рисования и сверки идут до
 * минуты, а `proxy_read_timeout` в nginx — 60 с.
 *
 * **Адрес источника берётся из базы**, а не из запроса (решение владельца): клиент
 * называет номер кадра в паспорте или предыдущее задание цепочки. Чужое фото взять
 * нечем — ни номер, ни `parentId` на чужое предприятие не укажут.
 */
export async function POST(req: Request) {
  if (!imageAiEnabled()) return NextResponse.json({ error: "not_configured" }, { status: 503 });

  const body = (await req.json().catch(() => null)) as
    | {
        companyId?: string;
        productId?: string;
        photoIndex?: number;
        parentId?: string;
        instruction?: string;
        spokenLanguage?: string;
      }
    | null;
  if (!body?.companyId || !body.productId) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const instruction = parseInstruction(body.instruction);
  if (!instruction) return NextResponse.json({ error: "instruction_required" }, { status: 400 });

  const gate = await imageGate(body.companyId, body.productId);
  if ("error" in gate) {
    const status = gate.error === "unauth" ? 401 : gate.error === "not_found" ? 404 : 403;
    return NextResponse.json({ error: gate.error }, { status });
  }

  let sourceUrl: string | null = null;
  let chainRootUrl: string | null = null;
  let parentId: string | null = null;
  let depth = 0;

  if (typeof body.parentId === "string" && body.parentId) {
    // Повтор правки над результатом: исходник — черновик родителя, а сверять всё равно
    // будем с корнем цепочки (иначе пятая правка сверялась бы с четвёртой).
    const parent = await prisma.productImageJob.findFirst({
      where: { id: body.parentId, companyId: body.companyId, status: "DONE" },
      select: { id: true, chainRootUrl: true, sourceUrl: true, productId: true },
    });
    if (!parent || parent.productId !== body.productId) {
      return NextResponse.json({ error: "parent_not_found" }, { status: 404 });
    }
    parentId = parent.id;
    chainRootUrl = parent.chainRootUrl ?? parent.sourceUrl;
    // Глубина цепочки: считаем по корню, а не обходом связей — правок всего пять.
    depth = await prisma.productImageJob.count({
      where: {
        companyId: body.companyId,
        productId: body.productId,
        chainRootUrl: chainRootUrl,
        status: { notIn: ["REFUSED", "FAILED"] },
      },
    });
  } else if (typeof body.photoIndex === "number") {
    const photos = Array.isArray(gate.product.photos) ? gate.product.photos : [];
    const row = photos[body.photoIndex] as { url?: unknown } | undefined;
    const url = row?.url;
    if (!isOwnCompanyPhoto(url, body.companyId)) {
      return NextResponse.json({ error: "photo_not_found" }, { status: 404 });
    }
    sourceUrl = url as string;
    chainRootUrl = sourceUrl;
    depth = await prisma.productImageJob.count({
      where: {
        companyId: body.companyId,
        productId: body.productId,
        chainRootUrl: sourceUrl,
        status: { notIn: ["REFUSED", "FAILED"] },
      },
    });
  }

  const { textModel, imageModel } = imageModels();
  const created = await createImageJob({
    companyId: body.companyId,
    productId: body.productId,
    actorUserId: gate.userId,
    instruction,
    spokenLanguage: typeof body.spokenLanguage === "string" ? body.spokenLanguage.slice(0, 40) : null,
    sourceUrl,
    chainRootUrl,
    parentId,
    depth,
    textModel,
    imageModel,
  });
  if (!created.ok) {
    const usage = await imageUsage(body.companyId);
    return NextResponse.json({ error: created.reason, ...usage }, { status: 429 });
  }

  // Работа фоном в том же процессе; повисшее задание добивает сторож `jobStuck`.
  void runImageJob(created.jobId);

  return NextResponse.json({ ok: true, jobId: created.jobId, remainingToday: created.remainingToday });
}

/** Остаток суток и расход месяца — для экрана студии. */
export async function GET(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const companyId = new URL(req.url).searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  // Паспорта тут нет вовсе: вопрос про расход предприятия, значит и калитка про него.
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return NextResponse.json(await imageUsage(companyId));
}
