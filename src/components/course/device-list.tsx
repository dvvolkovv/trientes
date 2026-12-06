"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { unlinkCourseDevice } from "@/app/actions/courses";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Свои устройства курса (слайс EC). Отвязывает их **человек**, а не продавец: лимит
 * считается мягко, и единственный честный выход из «мест нет» — убрать своё же старое
 * устройство (приём «выйти на других устройствах» в BT).
 */
export function DeviceList({
  devices,
}: {
  locale: string;
  devices: readonly { id: string; label: string | null; lastSeen: string }[];
}) {
  const t = useTranslations("myCourses.devices");
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  if (devices.length === 0) return <p className="mt-2 text-[13px] text-muted">{t("empty")}</p>;

  return (
    <ul className="mt-3 flex flex-col gap-2">
      {devices.map((d) => (
        <li key={d.id} className="rounded-md border border-hairline p-2">
          <p className="text-[13px]">{d.label ?? t("unknown")}</p>
          <p className="text-[12px] text-muted">{t("lastSeen", { date: d.lastSeen })}</p>
          <button
            type="button"
            className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
            disabled={busy !== null}
            onClick={() => {
              setBusy(d.id);
              start(async () => {
                await unlinkCourseDevice(d.id);
                setBusy(null);
              });
            }}
          >
            {busy === d.id ? t("unlinking") : t("unlink")}
          </button>
        </li>
      ))}
    </ul>
  );
}
