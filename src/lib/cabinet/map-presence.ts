/**
 * Стоит ли предприятие на карте навигатора — и если нет, то почему (починка CT).
 *
 * Живой случай 28 ноября: студия Sangita заполнила карточку целиком (часы, одиннадцать
 * монет вместе с TAL, баннер, вид заведения), прошла модерацию — и на карте её не было
 * вовсе, потому что навигатор рисует **точки** (`CompanyPoint`), а точки у неё ни одной.
 * Кабинет об этом молчал: ни строки, ни подсказки. Молчание тут хуже отказа — человек
 * видит заполненную карточку и считает, что всё сделано (то же правило, которым BG
 * заставил говорить погасшую кнопку рассылки, а BI — объяснять «обманка хуже отказа»).
 *
 * Правило чистое, потому что его видно тесту; состояний четыре, и они разные по смыслу:
 *
 * - `null` — сказать нечего: предприятие ещё не одобрено (это видно и так), снято
 *   надзором (об этом уже есть красная плашка), стоит живой точкой или **само выбрало
 *   онлайн** — онлайн-магазин без адреса нечего гнать на карту.
 * - `"pending"` — точка подана и ждёт модератора: на карте появится после одобрения.
 * - `"supervised"` — точка одобрена, но снята надзором (AQ): с карты её убрал
 *   `suspendedAt`, и владелец должен узнать это здесь, а не по пропавшей булавке.
 * - `"none"` — точек нет вовсе (или прежняя отклонена): нужно завести.
 */
export type MapPresence = "pending" | "supervised" | "none";

export type PresencePoint = {
  type: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  suspendedAt: Date | null;
};

export function mapPresence(company: {
  status: "PENDING" | "APPROVED" | "REJECTED";
  suspendedAt: Date | null;
  points: PresencePoint[];
}): MapPresence | null {
  if (company.status !== "APPROVED") return null;
  if (company.suspendedAt) return null;

  const physical = company.points.filter((p) => p.type !== "ONLINE");
  if (physical.some((p) => p.status === "APPROVED" && !p.suspendedAt)) return null;
  if (physical.some((p) => p.status === "PENDING")) return "pending";
  if (physical.some((p) => p.status === "APPROVED" && p.suspendedAt)) return "supervised";
  // Онлайн-точка — заявление «магазин без адреса», и гнать его на карту незачем.
  if (company.points.some((p) => p.type === "ONLINE")) return null;
  return "none";
}
