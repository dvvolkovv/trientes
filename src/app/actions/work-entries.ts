"use server";

import { revalidatePath } from "next/cache";
import { getViewerCompanyById, canEditSection } from "@/lib/business";
import { timesheetEnabled } from "@/lib/hr/gate";
import { clearWorkEntry, setWorkEntry } from "@/lib/hr/write";
import { parseWorkEntry } from "@/lib/hr/timesheet";

/**
 * Двери отметок рабочего времени (слайс HL).
 *
 * Право — `reports: EDIT`: ТЗ отдаёт табель бухгалтеру, а начисление это деньги (правило
 * CN/EL). Калитка стоит **в самом действии**, а не только на экране: серверное действие
 * вызывается прямым запросом (дыра BA).
 */

type Gate =
  | { ok: true; companyId: string; userId: string }
  | { ok: false; reason: "unauth" | "forbidden" | "not_found" | "module_off" };

async function gate(companyId: string): Promise<Gate> {
  const { userId, company, permissions } = await getViewerCompanyById(companyId);
  if (!userId) return { ok: false, reason: "unauth" };
  if (!company) return { ok: false, reason: "not_found" };
  if (!canEditSection(permissions, "reports")) return { ok: false, reason: "forbidden" };
  // Модуль выключен — табеля у предприятия нет вовсе, и запись мимо экрана не проходит
  // (та же калитка, что у страницы и у выгрузки: экран без действия не защита, урок HJ).
  if (!timesheetEnabled(company)) return { ok: false, reason: "module_off" };
  return { ok: true, companyId: company.id, userId };
}

export async function saveWorkEntry(input: {
  companyId: string;
  userId: string;
  month: string;
  day: string;
  minutes: number;
  note?: string;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const g = await gate(input.companyId);
  if (!g.ok) return { ok: false as const, reason: g.reason };

  const parsed = parseWorkEntry({ day: input.day, minutes: input.minutes, note: input.note }, input.month);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };

  const res = await setWorkEntry({
    companyId: g.companyId,
    userId: input.userId,
    authorId: g.userId,
    value: parsed.value,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

export async function removeWorkEntry(input: {
  companyId: string;
  userId: string;
  day: string;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const g = await gate(input.companyId);
  if (!g.ok) return { ok: false as const, reason: g.reason };

  const res = await clearWorkEntry({
    companyId: g.companyId,
    userId: input.userId,
    authorId: g.userId,
    day: input.day,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}
