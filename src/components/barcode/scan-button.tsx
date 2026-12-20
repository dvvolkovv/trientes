"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { scanFrame } from "@/lib/barcode/scan";
import { parseGtin } from "@/lib/products/gtin";
import { CameraScanner, useCameraSupported, type ScanDecoder } from "@/components/scan/camera-scanner";

/**
 * Сканер штрихкода камерой телефона (BB-2).
 *
 * Камера и чтение кадров живут в `CameraScanner` (слайс HP) — здесь осталось то, что
 * принадлежит штрихкоду: какие форматы просить у браузерного читателя, чем читать кадр,
 * если его нет (весь Safari), и чего нельзя — верить любому из них на слово: код
 * проверяется контрольной цифрой (`parseGtin`) и должен прочитаться **дважды**, иначе
 * одна осечка завела бы паспорт чужого товара.
 *
 * Камеры нет вовсе — кнопки нет вовсе: обещать «нажми и сними» там, где снять нечем,
 * хуже, чем не обещать. Набор цифр руками остаётся всегда — сканер это помощь, а не
 * единственная дверь.
 */

const DECODER: ScanDecoder = {
  formats: ["ean_13", "ean_8", "upc_a", "upc_e"],
  fromNative: (raw) => parseGtin(raw),
  fromFrame: (frame) => scanFrame(frame),
  confirmations: 2,
};

export function BarcodeScanButton({ onCode, className }: { onCode: (code: string) => void; className?: string }) {
  const t = useTranslations("scanner");
  const supported = useCameraSupported();
  const [open, setOpen] = useState(false);

  if (!supported) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? "h-12 px-4 rounded-md border border-hairline text-sm whitespace-nowrap flex items-center gap-2 hover:border-accent"}
      >
        <span aria-hidden>📷</span>
        {t("open")}
      </button>
      {open ? (
        <CameraScanner
          decoder={DECODER}
          labels={{
            title: t("title"),
            hint: t("hint"),
            manual: t("manual"),
            cancel: t("cancel"),
            error: (reason) => t(`error.${reason}`),
          }}
          onClose={() => setOpen(false)}
          onCode={(code) => {
            setOpen(false);
            onCode(code);
          }}
        />
      ) : null}
    </>
  );
}
