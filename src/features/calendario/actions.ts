"use server";

import type { CalendarEvent } from "./events";
import { listMonthEvents } from "./queries";

/** Chamada pelo calendário ao trocar de mês: os eventos daquele mês, já no fuso do servidor. */
export async function loadMonthEvents(year: number, month: number): Promise<CalendarEvent[]> {
  return listMonthEvents(year, month);
}