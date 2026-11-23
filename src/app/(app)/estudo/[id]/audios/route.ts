// Lista os áudios de narração do Estudo (`<pasta>/audios/*.json` com o .mp3 ao lado), só das células que existem.
import { listCellAudios } from "@/features/voz/cell-audio";
import { studyForAudio } from "@/features/voz/cell-audio-route";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const study = await studyForAudio(id);
  if (!study.ok) return study.response;
  if (study.folder === null) return Response.json({ audios: [] });
  const ids = new Set(study.doc.cells.map((cell) => cell.id));
  const audios = (await listCellAudios(study.folder)).filter((meta) => ids.has(meta.cellId));
  return Response.json({ audios }, { headers: { "Cache-Control": "no-store" } });
}
