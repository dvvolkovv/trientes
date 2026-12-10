/**
 * Строки разговора для браузера: `Date` → ISO (слайс FI).
 *
 * Отдельным чистым модулем, потому что их собирают **две** страницы — покупателя и
 * магазина, — и до слайса собирали двумя копиями: новое поле (пометка «по занятию»)
 * пришлось бы дописывать в оба места, а забытое второе тихо потеряло бы его (ровно
 * дефект двух сборок одной витрины, живой прогон BX).
 */
import type { CustomerMessageRow } from "@/lib/customer-messages/read";

export type ThreadViewRowData = {
  id: string;
  body: string;
  side: CustomerMessageRow["side"];
  createdAt: string;
  mine: boolean;
  withdrawn: boolean;
  authorLabel: string | null;
  authorUserId: string | null;
  slot: { id: string; name: string; startsAt: string; timezone: string } | null;
};

export function threadViewRows(rows: readonly CustomerMessageRow[]): ThreadViewRowData[] {
  return rows.map((row) => ({
    id: row.id,
    body: row.body,
    side: row.side,
    createdAt: row.createdAt.toISOString(),
    mine: row.mine,
    withdrawn: row.withdrawn,
    authorLabel: row.authorLabel,
    authorUserId: row.authorUserId,
    slot: row.slot
      ? {
          id: row.slot.id,
          name: row.slot.name,
          startsAt: row.slot.startsAt.toISOString(),
          timezone: row.slot.timezone,
        }
      : null,
  }));
}
