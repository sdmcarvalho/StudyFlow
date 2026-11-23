// Cliente da narração das células: lista os áudios guardados do Estudo, narra uma célula e monta as URLs de
// ouvir e baixar. As rotas ficam em `src/app/(app)/estudo/[id]/audios`.
import type { CellAudioMeta } from "@/features/voz/cell-audio-types";

export type { CellAudioMeta };

const MSG_NETWORK = "Não foi possível falar com o servidor. Tente de novo.";
const MSG_FAILED = "A narração falhou.";

function base(studyId: string): string {
  return `/estudo/${encodeURIComponent(studyId)}/audios`;
}

function isMeta(value: unknown): value is CellAudioMeta {
  if (typeof value !== "object" || value === null) return false;
  const { cellId, hash, geradoEm } = value as Record<string, unknown>;
  return typeof cellId === "string" && typeof hash === "string" && typeof geradoEm === "string";
}

/** Áudios guardados do Estudo. Qualquer falha → lista vazia (a narração continua possível). */
export async function fetchCellAudios(studyId: string): Promise<CellAudioMeta[]> {
  try {
    const response = await fetch(base(studyId), { cache: "no-store" });
    if (!response.ok) return [];
    const body = (await response.json()) as { audios?: unknown };
    return Array.isArray(body.audios) ? body.audios.filter(isMeta) : [];
  } catch {
    return [];
  }
}

/** Narra a célula SALVA. Erro do servidor vem com a mensagem dele (pt-BR). */
export async function narrateCell(
  studyId: string,
  cellId: string,
): Promise<{ ok: true; meta: CellAudioMeta } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch(`${base(studyId)}/${encodeURIComponent(cellId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  } catch {
    return { ok: false, message: MSG_NETWORK };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // corpo que não é JSON
  }
  if (response.ok && isMeta(body)) return { ok: true, meta: body };
  const message = (body as { message?: unknown } | null)?.message;
  return { ok: false, message: typeof message === "string" && message.trim() ? message : MSG_FAILED };
}

/** URLs de ouvir e baixar. `v` muda a cada narração: o navegador não toca o arquivo antigo do cache. */
export function cellAudioUrls(studyId: string, cellId: string, geradoEm: string): { url: string; downloadUrl: string } {
  const path = `${base(studyId)}/${encodeURIComponent(cellId)}`;
  const v = encodeURIComponent(geradoEm);
  return { url: `${path}?v=${v}`, downloadUrl: `${path}?baixar=1&v=${v}` };
}
