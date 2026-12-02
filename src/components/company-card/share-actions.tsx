"use client";

import { useState } from "react";
import { CardIcon } from "@/components/company-card/icons";
import { useTranslations } from "next-intl";
import { shareFileName, shareText, vcardText, type ShareBlock } from "@/lib/share/contact-card";
import { hoursIcs } from "@/lib/share/hours-ics";
import type { CardHours } from "@/lib/company-card/view";

/**
 * «Поделиться», «Скопировать» и «Сохранить в контакты» (ТЗ от 29.11.2026, § 5).
 *
 * Жалоба владельца: блоки «Реквизиты» и «Контакты» нельзя никому переслать.
 * Доступно **любому посетителю без входа** — это те же сведения, что уже видны
 * на странице, и требовать за них вход было бы придиркой.
 *
 * Системное меню «Поделиться» (мессенджеры, почта) есть только на телефоне и
 * только по защищённому соединению; где его нет — текст уходит в буфер. Поэтому
 * кнопка одна, а путей два: ветка решается в момент нажатия, а не на отрисовке —
 * иначе разметка сервера и браузера расходятся и страница падает в гидратации
 * (живой прогон BY).
 */

const BTN =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-[14px] border border-hairline bg-card-alt px-3.5 text-[12.5px] font-semibold text-foreground transition-colors hover:border-accent/60";

function download(name: string, mime: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

async function shareOrCopy(block: ShareBlock): Promise<"shared" | "copied" | "failed"> {
  const text = shareText(block);
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title: block.title, text, url: block.url });
      return "shared";
    } catch {
      // Отмена — не сбой: человек закрыл меню, и писать ему об этом незачем.
      return "shared";
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}

/** Кнопка-значок у заголовка блока: отдать его кому-нибудь. */
export function ShareIconButton({ block, label }: { block: ShareBlock; label: string }) {
  const t = useTranslations("companyShare");
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      aria-label={label}
      title={state === "copied" ? t("copied") : label}
      onClick={async () => {
        const result = await shareOrCopy(block);
        setState(result === "copied" ? "copied" : result === "failed" ? "failed" : "idle");
        if (result !== "failed") setTimeout(() => setState("idle"), 2500);
      }}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-hairline bg-card-alt text-[15px] transition-colors hover:border-accent/60"
    >
      {state === "copied" ? <span aria-hidden>✓</span> : state === "failed" ? <span aria-hidden>⚠</span> : <CardIcon name="share" />}
    </button>
  );
}

/**
 * Ряд под блоком: поделиться, скопировать текстом и — у контактов — карточка
 * контакта файлом. Три подписи разные: одно и то же слово на двух кнопках делает
 * выбор неоднозначным (правило AI о подписях).
 */
export function ShareRow({
  block,
  vcard,
  fileBase,
}: {
  block: ShareBlock;
  /** Данные карточки контакта. Пусто — кнопки «в контакты» нет вовсе. */
  vcard?: Parameters<typeof vcardText>[0];
  fileBase: string;
}) {
  const t = useTranslations("companyShare");
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <div className="mt-4 grid grid-cols-2 gap-2">
      <button
        type="button"
        className={BTN}
        onClick={() => {
          void shareOrCopy(block).then((r) => {
            if (r !== "failed") {
              setCopied(true);
              setTimeout(() => setCopied(false), 2500);
            }
          });
        }}
      >
        <CardIcon name="share" />
        {t("share")}
      </button>
      <button
        type="button"
        className={BTN}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(shareText(block));
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? <span aria-hidden>✓</span> : <CardIcon name="copy" />}
        {copied ? t("copied") : t("copy")}
      </button>
      {vcard ? (
        <button
          type="button"
          className={`${BTN} col-span-2`}
          onClick={() => {
            download(shareFileName(fileBase, "vcf"), "text/vcard;charset=utf-8", vcardText(vcard));
            setSaved(true);
            setTimeout(() => setSaved(false), 2500);
          }}
        >
          {saved ? <span aria-hidden>✓</span> : <CardIcon name="user" />}
          {t("vcard")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * «Добавить в календарь» (ТЗ § 6): недельные события по графику, внутри адрес и
 * ссылка на карточку — чтобы из календаря одним нажатием видеть, работает ли
 * предприятие сейчас.
 *
 * Без часового пояса кнопки нет вовсе: событие без пояса уехало бы на часы, а
 * обманка хуже отказа (правило BI, разбор BN).
 */
export function HoursCalendarButton({
  hours,
  name,
  address,
  url,
  uid,
}: {
  hours: CardHours;
  name: string;
  address: string | null;
  url: string;
  uid: string;
}) {
  const t = useTranslations("companyShare");
  const [saved, setSaved] = useState(false);
  if (!hours.timezone) return null;
  const build = () =>
    hoursIcs({
      name,
      week: hours.week,
      timezone: hours.timezone,
      address,
      url,
      now: new Date(),
      uid,
      summary: (companyName) => t("calendarSummary", { name: companyName }),
    });
  // Расписание из одних закрытых дней событий не даёт — тогда и кнопки нет.
  if (!build()) return null;
  return (
    <button
      type="button"
      className={`${BTN} mt-3`}
      onClick={() => {
        const file = build();
        if (!file) return;
        download(shareFileName(name, "ics"), "text/calendar;charset=utf-8", file);
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }}
    >
      {saved ? <span aria-hidden>✓</span> : <CardIcon name="cal" />}
      {saved ? t("calendarSaved") : t("calendar")}
    </button>
  );
}
