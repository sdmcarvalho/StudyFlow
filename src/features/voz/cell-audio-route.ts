// Preâmbulo das rotas de narração da célula (`/estudo/[id]/audios`): sessão, Estudo do próprio usuário e a pasta
// onde os áudios ficam. Só para o servidor.
import type { Cell } from "@/features/estudo/content-schema";
import { normalizeFolderPath } from "@/features/estudo/folder-path";
import { isForeignPath } from "@/features/estudo/path-api";
import { getStudyDocument, type StudyDocument } from "@/features/estudo/queries";
import { authErrorResponse } from "@/lib/auth-response";
import { CELL_ID } from "./cell-audio";

export const MSG_STUDY_NOT_FOUND = "Registro não encontrado.";
export const MSG_CELL_NOT_FOUND = "Célula não encontrada.";
export const MSG_AUDIO_FOLDER = "Defina uma pasta válida para guardar áudios";

export const fail = (status: number, message: string) => Response.json({ message }, { status });

export type StudyForAudio =
  | { ok: true; doc: StudyDocument; folder: string | null }
  | { ok: false; response: Response };

/** O Estudo do usuário atual e a pasta dele (`null` sem pasta válida, como nas imagens). */
export async function studyForAudio(id: unknown): Promise<StudyForAudio> {
  if (typeof id !== "string" || id.length === 0) return { ok: false, response: fail(404, MSG_STUDY_NOT_FOUND) };
  let doc: StudyDocument | null;
  try {
    doc = await getStudyDocument(id);
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return { ok: false, response };
    throw error;
  }
  if (!doc) return { ok: false, response: fail(404, MSG_STUDY_NOT_FOUND) };
  const folder = normalizeFolderPath(doc.pasta);
  return { ok: true, doc, folder: folder.ok && !isForeignPath(folder.path) ? folder.path : null };
}

/** A célula pedida, só se o id for válido e existir no conteúdo salvo; e a posição dela (a partir de 1). */
export function findCell(doc: StudyDocument, cellId: unknown): { cell: Cell; position: number } | null {
  if (typeof cellId !== "string" || !CELL_ID.test(cellId)) return null;
  const index = doc.cells.findIndex((cell) => cell.id === cellId);
  return index < 0 ? null : { cell: doc.cells[index], position: index + 1 };
}
