"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { parseOpenToOffers, type OffersRefusal, type OpenToOffersInput } from "@/lib/specialists/offers";
import { isCountryCode } from "@/lib/countries";
import {
  enableBlocker,
  parseProfileInput,
  type ProfileInput,
  type EnableBlocker,
  type ProfileRefusal,
} from "@/lib/specialists/profile";

async function requireUserId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

export type OffersResult =
  | { ok: true; openToOffers: boolean }
  | { ok: false; reason: "unauth" | OffersRefusal };

export type SpecialistActionResult =
  | { ok: true; enabled: boolean }
  | { ok: false; reason: "unauth" | ProfileRefusal | NonNullable<EnableBlocker> };

/**
 * Сохранение профиля. Форма пишется и выключенной: профиль заполняется по частям,
 * и требовать полноты от черновика незачем — полноту требует **включение**.
 */
export async function saveSpecialistProfile(input: ProfileInput): Promise<SpecialistActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };

  const parsed = parseProfileInput(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const v = parsed.values;

  const existing = await prisma.specialistProfile.findUnique({
    where: { userId },
    select: { enabled: true },
  });

  // Включённый профиль правится только в полноту: без пояса «свободен сейчас» не
  // считается, и человек остался бы в состоянии «не знаю» (правило BN).
  if (existing?.enabled) {
    const blocker = enableBlocker(v);
    if (blocker) return { ok: false, reason: blocker };
  }

  // Пишутся только поля человека: профессия, цена, зона и график принадлежат
  // направлению (слайс GF), и писать их отсюда значило бы завести второго автора.
  const data = { headline: v.headline, about: v.about, timezone: v.timezone };

  await prisma.specialistProfile.upsert({
    where: { userId },
    create: { userId, enabled: false, ...data },
    update: data,
  });
  revalidatePath("/", "layout");
  return { ok: true, enabled: existing?.enabled ?? false };
}

/**
 * Выключатель самого профиля. Включение требует полноты и говорит, чего не хватает;
 * выключение не требует ничего и ничего не удаляет — профессии, зона и график
 * остаются человеку (решение слайса).
 */
export async function setSpecialistEnabled(enabled: unknown): Promise<SpecialistActionResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };
  const want = enabled === true || enabled === "true";

  const row = await prisma.specialistProfile.findUnique({ where: { userId } });
  if (!want) {
    if (row) await prisma.specialistProfile.update({ where: { userId }, data: { enabled: false } });
    revalidatePath("/", "layout");
    return { ok: true, enabled: false };
  }

  // Профиля нет вовсе — первое нажатие заводит его черновиком и честно отказывает
  // во включении: пояса у черновика ещё нет.
  if (!row) {
    await prisma.specialistProfile.create({ data: { userId, enabled: false, skills: [], radiusKm: 5 } });
    revalidatePath("/", "layout");
    return { ok: false, reason: "timezone_required" };
  }

  const blocker = enableBlocker({ timezone: row.timezone });
  if (blocker) return { ok: false, reason: blocker };

  await prisma.specialistProfile.update({ where: { userId }, data: { enabled: true } });
  revalidatePath("/", "layout");
  return { ok: true, enabled: true };
}

/**
 * «Открыт для предложений компаний» (слайс GG, ТЗ § «Видимость для компаний»).
 *
 * Выключатель и его уточнения пишутся одной дверью: это одна настройка одного
 * человека, и вторая дверь к ней разошлась бы с первой (правило BW). Профиля
 * ещё нет — заводим черновиком, как это делает `setSpecialistEnabled`: включать
 * переключатель до профиля незачем, но и терять набранное нельзя.
 */
export async function saveOpenToOffers(input: OpenToOffersInput): Promise<OffersResult> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, reason: "unauth" };

  const services = await prisma.specialistService.findMany({
    where: { userId },
    select: { id: true },
  });
  const parsed = parseOpenToOffers(input, {
    serviceIds: services.map((s) => s.id),
    isCountry: isCountryCode,
  });
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const v = parsed.values;

  const data = {
    openToOffers: v.openToOffers,
    offerKinds: v.kinds,
    offerServiceIds: v.serviceIds,
    offerCountries: v.countries,
    offerCities: v.cities,
  };
  await prisma.specialistProfile.upsert({
    where: { userId },
    create: { userId, enabled: false, skills: [], radiusKm: 5, ...data },
    update: data,
  });
  return { ok: true, openToOffers: v.openToOffers };
}
