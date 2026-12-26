/**
 * Готовые должности. Это только заполнение матрицы — после нажатия
 * галочки правятся руками, иначе шаблон становится рамкой, из которой не выйти.
 */
import type { StaffLevel } from "@/lib/authz/policy";
import { QUEUES, type QueueKey } from "@/lib/cases/queues";

export type PresetKey = "readOnly" | "reviewer" | "senior" | "kybOfficer" | "support" | "disputeOfficer" | "amlOfficer" | "payoutOfficer";

export const STAFF_PRESETS: { key: PresetKey }[] = [
  { key: "readOnly" },
  { key: "reviewer" },
  { key: "senior" },
  { key: "kybOfficer" },
  { key: "support" },
  { key: "disputeOfficer" },
  { key: "amlOfficer" },
  { key: "payoutOfficer" },
];

export function presetGrants(key: PresetKey): Record<QueueKey, StaffLevel> {
  const all = (level: StaffLevel) =>
    Object.fromEntries(QUEUES.map((q) => [q.key, level])) as Record<QueueKey, StaffLevel>;

  switch (key) {
    case "readOnly":
      return all("VIEW");
    case "senior":
      return all("APPROVE");
    case "reviewer":
      return {
        ...all("VIEW"),
        coinCards: "HANDLE",
        coinRequests: "HANDLE",
        points: "HANDLE",
        pointReports: "HANDLE",
      };
    case "kybOfficer":
      return { ...all("VIEW"), kyb: "APPROVE", companies: "APPROVE" };
    // Поддержка (слайс GY): своя очередь целиком, остальное — только смотреть.
    // Закрывать обращения она обязана сама, иначе ответ некому завершить, а вторая
    // подпись обращению не нужна (`SINGLE_SIGN_OFF`).
    case "support":
      return { ...all("VIEW"), support: "APPROVE" };
    // Арбитр споров (слайс HN, ТЗ называет эту роль прямо): своя очередь целиком,
    // остальное — только смотреть. Решение отменяет чужую продажу, и вторая подпись
    // ему нужна, поэтому `APPROVE` даётся, а `SINGLE_SIGN_OFF` — нет.
    case "disputeOfficer":
      return { ...all("VIEW"), disputes: "APPROVE" };
    // Офицер AML (слайс IV): своя очередь целиком, остальное — только смотреть.
    // «Риск подтверждён» — тяжёлое слово о предприятии, поэтому вторая подпись остаётся.
    case "amlOfficer":
      return { ...all("VIEW"), aml: "APPROVE" };
    // Офицер выплат (слайс IZ): очередь смен кошелька целиком, остальное — смотреть.
    case "payoutOfficer":
      return { ...all("VIEW"), payouts: "APPROVE" };
  }
}
