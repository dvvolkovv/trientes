"use client";

import { useId, useRef, type ChangeEvent } from "react";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Своя кнопка выбора файла вместо системного поля.
 *
 * Подпись системного поля рисует **браузер**, а не мы: на русском экране она
 * остаётся английской («Choose File · No file chosen»), и это ровно то, что
 * владелец увидел 19 декабря в карточке предприятия. Ширину её тоже не унять —
 * поле не сжимается ниже своей подписи и уезжает за край узкого экрана
 * (находка CC о поле бумаг на 280 px).
 *
 * Поэтому поле прячется, а нажатие ему передаёт наша кнопка — тот же приём,
 * которым слайс HD починил знак фирменного QR. Имя выбранного файла не
 * показываем: все наши двери загрузки отправляют файл сразу по выбору, и строка
 * «файл не выбран» рядом с кнопкой означала бы состояние, которого нет.
 */
export function FilePicker({
  label,
  accept,
  multiple,
  disabled,
  onFiles,
  className,
}: {
  label: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  /** Выбранные файлы. Поле очищается после вызова: тот же файл выбирают дважды. */
  onFiles: (files: FileList) => void;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  function change(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (files && files.length > 0) onFiles(files);
    e.target.value = "";
  }
  return (
    <>
      <input
        ref={ref}
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        className="hidden"
        onChange={change}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => ref.current?.click()}
        className={`${ADMIN_BUTTON_SECONDARY} ${disabled ? "opacity-50" : ""} ${className ?? ""}`}
      >
        {label}
      </button>
    </>
  );
}
