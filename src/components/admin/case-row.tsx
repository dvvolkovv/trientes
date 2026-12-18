import Link from "next/link";
import { SLA_DOT } from "@/lib/admin-ui";
import type { SlaState } from "@/lib/cases/types";

export function CaseRowCard({
  href,
  title,
  statusLabel,
  slaLabel,
  sla,
  assigneeLabel,
  handledLabel,
  unreadLabel,
}: {
  href: string;
  title: string;
  statusLabel: string;
  slaLabel: string;
  sla: SlaState;
  assigneeLabel: string | null;
  handledLabel: string;
  unreadLabel: string | null;
}) {
  return (
    <Link
      href={href}
      className="block rounded-[18px] border border-hairline bg-card p-4 transition-colors hover:border-accent/50"
    >
      <div className="mb-1.5 flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        {/* Заголовок обязан сжиматься: у ячейки flex минимум — `min-content`, и
            без `min-w-0` длинное название дела растягивало документ (замер на
            320 px дал 345 px — дефект жил с AN, пока в очереди не оказалось дела
            с длинным именем). */}
        <b className="min-w-0 break-words text-[14px] font-semibold leading-tight">{title}</b>
        <span className="flex shrink-0 items-center gap-1.5">
          {unreadLabel ? (
            <span className="rounded-full bg-accent px-2 py-1 text-[10px] font-bold text-accent-foreground">
              🔔 {unreadLabel}
            </span>
          ) : null}
          <span className="rounded-full bg-card-alt px-2 py-1 text-[10px] font-semibold text-muted-strong">
            {statusLabel}
          </span>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className={`block h-1.5 w-1.5 rounded-full ${SLA_DOT[sla]}`} />
          {slaLabel}
        </span>
        {assigneeLabel ? <span>· {assigneeLabel}</span> : null}
        <span>· {handledLabel}</span>
      </div>
    </Link>
  );
}
