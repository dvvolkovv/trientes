/**
 * Что о специалисте знает карта (слайс DB).
 *
 * Форма одна на обе стороны — маршрут фида и навигатор, — иначе поле,
 * добавленное в ответ, пришлось бы помнить в двух местах (болезнь списка
 * локалей, уборка AU).
 */

import type { SpecialistSkill } from "@/lib/specialists/skills";

export type MapSpecialist = {
  username: string;
  name: string;
  avatarUrl: string | null;
  skills: SpecialistSkill[];
  headline: string | null;
  /** Центр зоны выезда, а не дом: решение слайса. */
  lat: number;
  lon: number;
  radiusKm: number;
};
