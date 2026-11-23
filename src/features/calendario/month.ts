import { toIsoDate } from "@/lib/dates";

export type MonthRef = { year: number; month: number };

export const MONTH_NAMES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

/** Domingo primeiro, igual ao `startOfWeek` da Agenda. */
export const WEEKDAY_NAMES = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;

export type CalendarDay = {
  /** AAAA-MM-DD no fuso local. */
  iso: string;
  day: number;
  /** Falso nos dias do mês anterior/seguinte que completam a primeira e a última semana. */
  inMonth: boolean;
  isToday: boolean;
};

/** `AAAA-MM-DD` → mês (0 a 11) e ano. */
export function monthOf(isoDate: string): MonthRef {
  const [year, month] = isoDate.split("-");
  return { year: Number(year), month: Number(month) - 1 };
}

export function monthLabel({ year, month }: MonthRef): string {
  return `${MONTH_NAMES[month]} de ${year}`;
}

/** Anda `delta` meses, virando o ano quando passa de dezembro/janeiro. */
export function addMonths(reference: MonthRef, delta: number): MonthRef {
  const index = reference.year * 12 + reference.month + delta;
  const year = Math.floor(index / 12);
  return { year, month: index - year * 12 };
}

export function addYears(reference: MonthRef, delta: number): MonthRef {
  return { year: reference.year + delta, month: reference.month };
}

/** Semanas completas (domingo a sábado) que cobrem o mês. */
export function monthWeeks({ year, month }: MonthRef, todayIso: string): CalendarDay[][] {
  const firstWeekday = new Date(year, month, 1).getDay();
  const totalCells = Math.ceil((firstWeekday + daysInMonth(year, month)) / 7) * 7;

  const days: CalendarDay[] = [];
  for (let index = 0; index < totalCells; index++) {
    const date = new Date(year, month, 1 - firstWeekday + index);
    const iso = toIsoDate(date);
    days.push({
      iso,
      day: date.getDate(),
      inMonth: date.getFullYear() === year && date.getMonth() === month,
      isToday: iso === todayIso,
    });
  }

  const weeks: CalendarDay[][] = [];
  for (let start = 0; start < days.length; start += 7) {
    weeks.push(days.slice(start, start + 7));
  }
  return weeks;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}