import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireOwnAccount } from "@/lib/account/gate";
import { MARKS_PER_DAY, parseMark } from "@/lib/life/rules";
import { LIFE_PHOTO_MAX_BYTES, lifePhotoExt, lifeRoot } from "@/lib/life/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Отметка «Я здесь» с фото — **одна дверь** на строку и файл (приём расхода HM и досье DF):
 * две двери дали бы либо отметку без фото, либо фото без отметки — двух авторов одной
 * записи (правило BI). Калитка — сам сеанс и включённый раздел; проверка в двери, а не на
 * экране: маршрут вызывается прямым запросом (дыра BA).
 */
export async function POST(req: Request) {
  const me = await requireOwnAccount();
  if (!me.ok) return NextResponse.json({ error: me.reason }, { status: me.reason === "unauth" ? 401 : 403 });
  const u = await prisma.user.findUnique({ where: { id: me.userId }, select: { lifeEnabledAt: true } });
  if (!u?.lifeEnabledAt) return NextResponse.json({ error: "disabled" }, { status: 403 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });
  const num = (k: string) => {
    const v = form.get(k);
    if (typeof v !== "string" || v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };
  const file = form.get("file");
  const hasFile = file instanceof File && file.size > 0;

  const parsed = parseMark({
    lat: num("lat"),
    lon: num("lon"),
    placeLabel: form.get("placeLabel"),
    note: form.get("note"),
    hasPhoto: hasFile,
  });
  if (!parsed.ok) return NextResponse.json({ error: parsed.reason }, { status: 400 });

  // Потолок до работы (приём BC): файл не пишем, если отметку всё равно не примем.
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const today = await prisma.lifeMark.count({ where: { userId: me.userId, createdAt: { gte: since } } });
  if (today >= MARKS_PER_DAY) return NextResponse.json({ error: "too_many_today" }, { status: 429 });

  let photoName: string | null = null;
  const dir = join(lifeRoot(), me.userId);
  if (hasFile) {
    const bytes = Buffer.from(await (file as File).arrayBuffer());
    if (bytes.length > LIFE_PHOTO_MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    const ext = lifePhotoExt(bytes.subarray(0, 16));
    if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });
    photoName = `${randomBytes(12).toString("hex")}.${ext}`;
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, photoName), bytes);
  }

  try {
    const row = await prisma.lifeMark.create({ data: { userId: me.userId, ...parsed.value, photoName } });
    revalidatePath("/[locale]/cabinet/life", "page");
    return NextResponse.json({ ok: true, id: row.id });
  } catch (e) {
    // Строка не записалась — файл-сирота не остаётся (приём FP).
    if (photoName) await rm(join(dir, photoName), { force: true }).catch(() => {});
    throw e;
  }
}
