import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/redis";
import { photoExt, selfEmployedRoot } from "@/lib/self-employed/files";
import { DAILY_EXPENSES, EXPENSE_PHOTO_MAX_BYTES, validateExpense } from "@/lib/self-employed/rules";
import { addSelfEmployedExpense } from "@/lib/self-employed/write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Расход с фотографией чека — **одна дверь** на строку и файл (слайс HM, приём DF).
 *
 * Почему не серверное действие плюс отдельная загрузка: две двери дали бы либо строку без
 * доказательства, либо файл без строки, то есть двух авторов одной записи (правило BI).
 *
 * Потолок суточный и считается **до** работы (приём BC); нет Redis — потолка нет, но
 * дверь не запираем (правило AR): свой учёт человеку важнее нашего кэша.
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const account = await prisma.selfEmployedAccount.findUnique({
    where: { userId },
    select: { id: true, disabledAt: true },
  });
  if (!account || account.disabledAt) return NextResponse.json({ error: "not_active" }, { status: 403 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });

  const today = new Date().toISOString().slice(0, 10);
  const parsed = validateExpense(
    {
      day: String(form.get("day") ?? ""),
      category: String(form.get("category") ?? ""),
      amount: String(form.get("amount") ?? ""),
      currency: String(form.get("currency") ?? ""),
      note: String(form.get("note") ?? ""),
      orderId: String(form.get("orderId") ?? ""),
    },
    today,
  );
  if (!parsed.ok) return NextResponse.json({ error: parsed.reason }, { status: 400 });

  try {
    const key = `self-employed:expenses:${account.id}:${today}`;
    const used = Number((await redis.get(key)) ?? 0);
    if (used >= DAILY_EXPENSES) return NextResponse.json({ error: "daily_limit" }, { status: 429 });
    await redis.set(key, String(used + 1), "EX", 60 * 60 * 36);
  } catch {
    // Redis молчит — потолка нет, но дверь не запираем (правило AR): свой учёт человеку
    // важнее нашего кэша.
  }

  let photoName: string | null = null;
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length > EXPENSE_PHOTO_MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });
    const ext = photoExt(bytes.subarray(0, 16));
    if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });
    photoName = `${randomBytes(12).toString("hex")}.${ext}`;
    await mkdir(join(selfEmployedRoot(), account.id), { recursive: true });
    await writeFile(join(selfEmployedRoot(), account.id, photoName), bytes);
  }

  const res = await addSelfEmployedExpense({ userId, accountId: account.id, value: parsed.value, photoName });
  if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 400 });

  revalidatePath("/", "layout");
  return NextResponse.json({ ok: true, id: res.id });
}
