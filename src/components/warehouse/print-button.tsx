"use client";

import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/** Печать акта: страница свёрстана под бумагу, кнопка лишь зовёт печать браузера. */
export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" className={`${ADMIN_BUTTON_SECONDARY} md:w-auto`} onClick={() => window.print()}>
      {label}
    </button>
  );
}
