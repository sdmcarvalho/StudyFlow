import { MONTH_NAMES } from "./month";

/** Uma célula que aparece num dia do calendário (criada ou alterada). Módulo puro: o cliente agrupa por dia. */
export type CalendarCellEvent = {
  studyId: string;
  studyDescricao: string;
  cellId: string;
  /** Posição 1-based da célula no documento ("Célula 4"). */
  cellNumber: number;
  /** Primeira linha com texto da célula. */
  preview: string;
};

export type CalendarEvent = CalendarCellEvent & { date: string };

/** Primeira linha não vazia do texto, sem os espaços das pontas. */
export function firstLine(texto: string): string {
  const line = texto.split("\n").find((candidate) => candidate.trim() !== "");
  return line?.trim() ?? "";
}

/** Primeira linha sem a marcação Markdown que só atrapalharia na lista (título, negrito, código, link, imagem). */
export function previewLine(texto: string): string {
  return firstLine(texto)
    .replace(/^#{1,6}\s+/, "")
    .replace(/^>\s?/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1");
}

export function groupEventsByDay(events: CalendarEvent[]): Record<string, CalendarCellEvent[]> {
  const days: Record<string, CalendarCellEvent[]> = {};
  for (const { date, ...cell } of events) {
    (days[date] ??= []).push(cell);
  }
  return days;
}

/** "AAAA-MM-DD" → "22 de Novembro de 2026", para o título do modal. */
export function fullDayLabel(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return `${day} de ${MONTH_NAMES[month - 1]} de ${year}`;
}