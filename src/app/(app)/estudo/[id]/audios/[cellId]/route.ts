// Narração de uma célula: POST narra a célula SALVA (motor e configuração da Configuração → Voz) e guarda o MP3
// em `<pasta>/audios/<id>.mp3`; GET serve o MP3 (com `?baixar=1`, como download com o nome do Estudo).
import { rejectUnsafePost } from "@/features/ai/route-guard";
import { readCellAudio, writeCellAudio } from "@/features/voz/cell-audio";
import {
  fail,
  findCell,
  MSG_AUDIO_FOLDER,
  MSG_CELL_NOT_FOUND,
  studyForAudio,
} from "@/features/voz/cell-audio-route";
import { VoiceError } from "@/features/voz/engine/types";
import { MSG_NO_NARRATION_TEXT, SampleError, synthesizeCellMp3 } from "@/features/voz/jobs";
import { speechHash } from "@/features/voz/narration-hash";
import { getVoiceSettingsWithKey } from "@/features/voz/queries";
import { toSpeakable } from "@/features/voz/speakable";
import { authErrorResponse } from "@/lib/auth-response";
import { getCurrentUserId } from "@/lib/current-user";

type Ctx = { params: Promise<{ id: string; cellId: string }> };

const SAVE_FAILED = "Não foi possível guardar o áudio.";

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const rejected = rejectUnsafePost(request);
  if (rejected) return rejected;
  const { id, cellId } = await ctx.params;
  const study = await studyForAudio(id);
  if (!study.ok) return study.response;
  const found = findCell(study.doc, cellId);
  if (!found) return fail(404, MSG_CELL_NOT_FOUND);
  if (study.folder === null) return fail(400, MSG_AUDIO_FOLDER);
  const text = toSpeakable(found.cell.texto);
  if (!/[\p{L}\p{N}]/u.test(text)) return fail(400, MSG_NO_NARRATION_TEXT);

  let mp3: Buffer;
  try {
    const userId = await getCurrentUserId();
    const { settings, apiKey } = await getVoiceSettingsWithKey();
    mp3 = await synthesizeCellMp3(userId, `${study.doc.id}:${found.cell.id}`, settings, apiKey, text);
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;
    if (error instanceof SampleError) return fail(error.status, error.message);
    if (error instanceof VoiceError) return fail(500, error.message);
    console.error("Falha na narração da célula:", error);
    return fail(500, "A geração de voz falhou.");
  }

  try {
    const meta = await writeCellAudio(study.folder, found.cell.id, mp3, speechHash(found.cell.texto));
    return Response.json(meta);
  } catch (error) {
    console.error("Falha ao guardar o áudio da célula:", error);
    return fail(500, SAVE_FAILED);
  }
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { id, cellId } = await ctx.params;
  const study = await studyForAudio(id);
  if (!study.ok) return study.response;
  const found = findCell(study.doc, cellId);
  if (!found || study.folder === null) return fail(404, MSG_CELL_NOT_FOUND);
  const mp3 = await readCellAudio(study.folder, found.cell.id);
  if (!mp3) return fail(404, "Áudio não encontrado.");

  const headers: Record<string, string> = {
    "Content-Type": "audio/mpeg",
    "Content-Length": String(mp3.length),
    "Cache-Control": "no-store",
  };
  if (new URL(request.url).searchParams.get("baixar") === "1") {
    const name = `${study.doc.descricao} - célula ${found.position}.mp3`;
    headers["Content-Disposition"] =
      `attachment; filename="celula-${found.position}.mp3"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }
  return new Response(new Uint8Array(mp3), { headers });
}
