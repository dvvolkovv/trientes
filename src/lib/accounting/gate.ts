/**
 * Калитка раздела бухгалтерии (слайс HJ): модуль `accounting` включён?
 *
 * Одна функция на три двери — страницу, выгрузку и настройку валюты. Живой прогон поймал
 * ровно это: экран при выключенном модуле отдавал 404, а маршрут выгрузки — 200, то есть
 * журнал выносился наружу у предприятия, у которого раздела нет вовсе (дыра BA: серверная
 * дверь вызывается прямым запросом, и проверка на экране её не охраняет).
 */
import { companyModules, type CompanyModuleRow } from "@/lib/modules/company";

export function accountingEnabled(company: CompanyModuleRow): boolean {
  return companyModules(company).modules.includes("accounting");
}
