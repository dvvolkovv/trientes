"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { acceptProjectInvite } from "@/app/actions/project-invites";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

export function AcceptProjectInvite({
  token,
  locale,
  labels,
  /**
   * Предприятия человека: пусто у карточки монеты и записи финтеха (их получает
   * он сам), непусто у паспорта товара — его хозяином становится предприятие
   * (слайс FC).
   */
  companies = [],
  companyLabel,
}: {
  token: string;
  locale: string;
  labels: { accept: string; accepted: string; errors: Record<string, string> };
  companies?: { id: string; name: string }[];
  companyLabel?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-col gap-2.5">
      {companies.length > 1 ? (
        <label className="block space-y-1">
          <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{companyLabel}</span>
          <select
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="w-full rounded-md border border-hairline bg-card px-3 py-2 text-base md:text-sm"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : companies.length === 1 ? (
        <p className="text-[12.5px] text-muted">
          {companyLabel}: <span className="font-semibold">{companies[0].name}</span>
        </p>
      ) : null}

      <button
        type="button"
        disabled={pending || done}
        className={ADMIN_BUTTON}
        onClick={() =>
          start(async () => {
            const res = await acceptProjectInvite({
              token,
              locale,
              companyId: companies.length > 0 ? companyId : null,
            });
            if (!res.ok) {
              setError(labels.errors[res.reason] ?? labels.errors.failed);
              return;
            }
            setDone(true);
            router.push(res.href);
          })
        }
      >
        {labels.accept}
      </button>
      {error ? <p className="text-[12px] leading-snug text-down">{error}</p> : null}
      {done ? <p className="text-[12px] text-up">{labels.accepted}</p> : null}
    </div>
  );
}
