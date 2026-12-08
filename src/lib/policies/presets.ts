/**
 * Четыре готовых шаблона политик (ТЗ WPP 19.3), слайс ES.
 *
 * Реестр в коде, а дерево настроек — в базе: та же развилка, что справочник рубрик DX.
 * Имя готового шаблона нужно на двенадцати языках, и строка из базы вышла бы на экран
 * пустой (болезнь уборки AU); своё имя шаблона предприятия, наоборот, показывается как
 * есть и машинно не переводится (приём BV и DT).
 *
 * Отход от приёма `ROLE_TEMPLATES` (BE, «шаблон только заполняет галочки»): готовый
 * шаблон здесь **выбирается прямо**, потому что ТЗ ставит выбор из этих четырёх первым
 * шагом мастера, и требовать «сперва сохраните свой» значило бы, что у продавца без
 * администратора политик нет вовсе.
 *
 * Пятого «на всякий случай» не заводим (правило BE: за настройкой должно стоять
 * действие), и ни один готовый шаблон не ставит **предел**: предел — правило конкретной
 * организации своим сотрудникам, и объявить его за неё платформа не вправе.
 */
import type { PolicySettings } from "@/lib/policies/settings";

export const POLICY_PRESETS = ["retail", "wholesale", "service", "export"] as const;
export type PolicyPreset = (typeof POLICY_PRESETS)[number];

export function isPolicyPreset(raw: unknown): raw is PolicyPreset {
  return typeof raw === "string" && (POLICY_PRESETS as readonly string[]).includes(raw);
}

export const PRESET_SETTINGS: Record<PolicyPreset, PolicySettings> = {
  // Розничный товар: открытый доступ продавцов (так в проде с BB), фиксированная цена,
  // возврат две недели — общий срок, который продавец правит под свою страну.
  retail: {
    sellerAccess: "OPEN",
    priceMode: "FIXED",
    returnDays: 14,
  },
  // Оптовый с договорной ценой: подключение по заявке, цена договорная, сутки на ответ.
  wholesale: {
    sellerAccess: "ON_REQUEST",
    priceMode: "NEGOTIABLE",
    negotiateReplyHours: 24,
  },
  // Услуга или занятие: срок своевременной отмены записи. Возврата тут нет намеренно —
  // у услуги его место занимает отмена (слайс EA), а два срока рядом читались бы как
  // два разных обещания.
  service: {
    priceMode: "FIXED",
    cancelCutoffHours: 24,
  },
  // Товар с экспортным контролем: только авторизованные дилеры, двойное назначение,
  // лицензия и заявление о конечном использовании (слайс EG). Стран тут нет: их
  // называет сам производитель, а наш список был бы его решением за него.
  export: {
    sellerAccess: "AUTHORIZED",
    exportClass: "DUAL_USE",
    exportRequiresLicense: true,
    exportRequiresEndUse: true,
  },
};

export function presetSettings(key: unknown): PolicySettings | null {
  return isPolicyPreset(key) ? PRESET_SETTINGS[key] : null;
}
