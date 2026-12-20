/**
 * Калитка раздела табеля (слайс HL): модуль `hr` включён **и его зависимость выполнена**?
 *
 * Одна функция на три двери — страницу, отметку времени и выгрузку (приём `accountingEnabled`
 * в HJ): экран без серверной проверки не защита, серверная дверь вызывается прямым запросом
 * (дыра BA).
 *
 * Зависимость проверяется тем же `moduleBlocker`, которым гаснет плитка (GS). Живой прогон
 * поймал это сразу: `enabledModules` зависимостей не знает вовсе — она отвечает «включён ли»,
 * а «работает ли» отвечает блокировщик. Без второй проверки у предприятия без бухгалтерии
 * плитка гасла со словами, а прямой адрес раздела открывался.
 */
import { companyModules, type CompanyModuleRow } from "@/lib/modules/company";
import { moduleBlocker } from "@/lib/modules/registry";

export function timesheetEnabled(company: CompanyModuleRow): boolean {
  const { modules, facts } = companyModules(company);
  if (!modules.includes("hr")) return false;
  return moduleBlocker("hr", modules, facts) === null;
}
