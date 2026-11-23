import { backfillCellDates, parseStoredContent } from "@/features/estudo/content-schema";
import { getCurrentUserId } from "@/lib/current-user";
import { db } from "@/lib/db";
import { toIsoDate } from "@/lib/dates";
import { previewLine, type CalendarEvent } from "./events";

const MAX_PREVIEW = 200;

/** Células criadas ou alteradas no mês (0 a 11), de todos os Estudos ativos do usuário. */
export async function listMonthEvents(year: number, month: number): Promise<CalendarEvent[]> {
  if (!Number.isInteger(year) || !Number.isInteger(month)) return [];
  if (year < 1900 || year > 2100 || month < 0 || month > 11) return [];

  const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
  const userId = await getCurrentUserId();
  const records = await db.studyRecord.findMany({
    where: { userId, deletedAt: null },
    select: { id: true, descricao: true, conteudo: true, createdAt: true, updatedAt: true },
    orderBy: [{ descricao: "asc" }, { id: "asc" }],
  });

  const events: CalendarEvent[] = [];
  for (const record of records) {
    const cells = backfillCellDates(
      parseStoredContent(record.conteudo),
      record.createdAt.toISOString(),
      record.updatedAt.toISOString(),
    );
    cells.forEach((cell, index) => {
      // Criada e alterada no mesmo dia contam uma vez só.
      const days = new Set<string>();
      for (const iso of [cell.criadaEm, cell.alteradaEm]) {
        if (!iso) continue;
        const day = toIsoDate(new Date(iso));
        if (day.startsWith(prefix)) days.add(day);
      }
      if (days.size === 0) return;

      const preview = previewLine(cell.texto).slice(0, MAX_PREVIEW);
      for (const date of days) {
        events.push({
          date,
          studyId: record.id,
          studyDescricao: record.descricao,
          cellId: cell.id,
          cellNumber: index + 1,
          preview,
        });
      }
    });
  }

  return events.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.studyDescricao.localeCompare(b.studyDescricao, "pt-BR") ||
      a.cellNumber - b.cellNumber,
  );
}