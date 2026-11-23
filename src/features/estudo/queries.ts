import { getCurrentUserId } from "@/lib/current-user";
import { db } from "@/lib/db";
import { toIsoDate } from "@/lib/dates";
import { backfillCellDates, parseStoredContent, type Cell } from "./content-schema";
import { buildListPage, type ListPage } from "./list";

export type StudyDocument = { id: string; descricao: string; pasta: string; cells: Cell[] };

/** O id vem da rota: só um texto não vazio chega ao Prisma (um objeto de filtro atingiria outros registros). */
export async function getStudyDocument(id: string): Promise<StudyDocument | null> {
  if (typeof id !== "string" || id.length === 0) return null;
  const userId = await getCurrentUserId();
  const record = await db.studyRecord.findFirst({ where: { id, userId, deletedAt: null } });
  if (!record) return null;
  // Células gravadas antes de o editor datá-las herdam as datas do Estudo; o próximo salvamento as fixa.
  const cells = backfillCellDates(
    parseStoredContent(record.conteudo),
    record.createdAt.toISOString(),
    record.updatedAt.toISOString(),
  );
  return {
    id: record.id,
    descricao: record.descricao,
    pasta: record.pasta,
    cells,
  };
}

/** Pasta gravada do Estudo do usuário (ativo); `null` para id inválido, inexistente, alheio ou excluído. */
export async function getStudyFolder(id: string): Promise<string | null> {
  if (typeof id !== "string" || id.length === 0) return null;
  const userId = await getCurrentUserId();
  const record = await db.studyRecord.findFirst({
    where: { id, userId, deletedAt: null },
    select: { pasta: true },
  });
  return record?.pasta ?? null;
}

export async function listStudyRecords(params: { q?: string; page?: number }): Promise<ListPage> {
  const userId = await getCurrentUserId();
  const records = await db.studyRecord.findMany({
    where: { userId, deletedAt: null },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
  });

  const rows = records.map((record) => ({
    id: record.id,
    descricao: record.descricao,
    pasta: record.pasta,
    dataInicial: record.dataInicial,
    dataAtualizacao: toIsoDate(record.updatedAt),
  }));

  return buildListPage(rows, { q: params.q ?? "", page: params.page ?? 1 });
}
