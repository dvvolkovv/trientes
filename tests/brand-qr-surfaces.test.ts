import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Граница слайса HD: где предприятие показывает код покупателю, там он фирменный.
 *
 * Поверхностей у кода полторы дюжины, и забытая показывала бы чёрный код у
 * предприятия, которое настроило свой, — ровно тот дефект, который живой прогон BX
 * нашёл у выключателей витрины (их читал только фид). Поэтому каждый вызов
 * `QrCodeSvg`/`QrButton` в исходниках либо несёт `brand`, либо назван здесь с
 * причиной, почему не несёт.
 */
const ROOT = join(process.cwd(), "src");

/** Код показывает не предприятие — фирменного вида у него быть не может. */
const PLAIN_ON_PURPOSE: Record<string, string> = {
  // карточка мира: у товара двадцать продавцов, и чей вид тут взять — неизвестно
  "src/app/[locale]/product/[slug]/page.tsx": "паспорт принадлежит миру, а не продавцу",
  // рекомендует человек, а не магазин
  "src/components/product/recommend-button.tsx": "ссылку рекомендации даёт человек",
  // внутренние двери: команда предприятия, сотрудники платформы, кураторы карточек
  "src/components/business/invite-links.tsx": "приглашение в команду — внутренняя дверь",
  "src/components/admin/staff-invite-form.tsx": "приглашение сотрудника платформы — наша дверь",
  "src/components/coin-card-manage/invite-links.tsx": "приглашение куратора карточки монеты",
  // личный кошелёк: фирменный вид — настройка **предприятия** (слайс HD), а короткая
  // дорога существует без предприятия вовсе (слайс IA)
  "src/components/cabinet/personal-pay-section.tsx": "личная ссылка человека — фирмы у неё нет",
  // служебный код: его сканирует кошелёк владельца, а не покупатель, и фирменный вид
  // магазина тут ничего не обещает (слайс ID)
  "src/components/cabinet/wallet-pair-panel.tsx": "код сопряжения — служебный, не витрина",
  // сам рисователь и настройка: вид приходит в них параметром
  "src/components/qr-button.tsx": "сам компонент рисования",
  "src/components/brand-qr/manager.tsx": "экран настройки — предпросмотр своего же вида",
};

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("фирменный код на всех поверхностях предприятия", () => {
  const files = sources(ROOT);
  const uses = files
    .map((p) => ({ rel: p.slice(process.cwd().length + 1), text: readFileSync(p, "utf8") }))
    .filter((f) => /<QrCodeSvg|<QrButton/.test(f.text));

  // сторож сторожа: правило, которое ничего не нашло, — это не правило (урок GC)
  it("разбор находит сами вызовы", () => {
    const calls = uses.flatMap((f) => f.text.match(/<Qr(CodeSvg|Button)[\s\S]*?\/>/g) ?? []);
    expect(uses.length).toBeGreaterThanOrEqual(10);
    expect(calls.length).toBeGreaterThanOrEqual(10);
    expect(calls.filter((c) => /\bbrand=/.test(c)).length).toBeGreaterThanOrEqual(6);
  });

  it("каждое место показа кода либо фирменное, либо названо с причиной", () => {
    const missing: string[] = [];
    for (const f of uses) {
      if (f.rel in PLAIN_ON_PURPOSE) continue;
      // у каждого вызова в файле должен стоять brand
      const calls = f.text.match(/<Qr(CodeSvg|Button)[\s\S]*?\/>/g) ?? [];
      for (const call of calls) if (!/\bbrand=/.test(call)) missing.push(`${f.rel}: ${call.slice(0, 60)}…`);
    }
    expect(missing).toEqual([]);
  });

  it("список исключений не протух: каждый названный файл ещё рисует код", () => {
    const rels = new Set(uses.map((f) => f.rel));
    expect(Object.keys(PLAIN_ON_PURPOSE).filter((p) => !rels.has(p))).toEqual([]);
  });

  it("билет, абонемент, чек и этикетки читают настройку предприятия", () => {
    const surfaces = [
      "src/app/[locale]/ticket/[token]/page.tsx",
      "src/components/passes/pass-card-block.tsx",
      "src/app/[locale]/cabinet/companies/[id]/sales/page.tsx",
      "src/app/[locale]/cabinet/companies/[id]/sales/[saleId]/page.tsx",
      "src/app/[locale]/cabinet/companies/[id]/products/[productId]/labels/page.tsx",
    ];
    for (const rel of surfaces) {
      const text = readFileSync(join(process.cwd(), rel), "utf8");
      expect(/brandQrOf|pass\.brand/.test(text), rel).toBe(true);
    }
  });
});
