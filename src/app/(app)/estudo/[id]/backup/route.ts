// Backup da pasta do Estudo: `GET` devolve um zip com tudo o que há nela, com os caminhos a partir da pasta base
// (extrair na pasta base reproduz as pastas). Só para o dono do Estudo.
import { collectBackupEntries, createZipStream, zipFitsLimits, zipRootName } from "@/features/estudo/backup-zip";
import { normalizeFolderPath } from "@/features/estudo/folder-path";
import { baseFolder } from "@/features/estudo/folders";
import { isForeignPath } from "@/features/estudo/path-api";
import { getStudyFolder } from "@/features/estudo/queries";
import { authErrorResponse } from "@/lib/auth-response";
import { todayIso } from "@/lib/dates";

export const MSG_BACKUP_FOLDER = "Defina uma pasta válida para fazer o backup";
export const MSG_BACKUP_FOREIGN =
  "A pasta deste Estudo é de outro sistema operacional; faça o backup pelo servidor onde ela está.";
export const MSG_BACKUP_EMPTY = "A pasta deste Estudo ainda não tem arquivos.";
export const MSG_BACKUP_TOO_BIG = "A pasta passa de 4 GB ou de 65 535 arquivos; o backup em zip não cabe.";
const MSG_STUDY_NOT_FOUND = "Registro não encontrado.";

const fail = (status: number, message: string) => Response.json({ message }, { status });

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  let pasta: string | null;
  try {
    pasta = await getStudyFolder(id);
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;
    throw error;
  }
  if (pasta === null) return fail(404, MSG_STUDY_NOT_FOUND);

  const folder = normalizeFolderPath(pasta);
  if (!folder.ok) return fail(400, MSG_BACKUP_FOLDER);
  if (isForeignPath(folder.path)) return fail(400, MSG_BACKUP_FOREIGN);

  const root = zipRootName(folder.path, baseFolder());
  const entries = await collectBackupEntries(folder.path, root);
  if (entries.length === 0) return fail(404, MSG_BACKUP_EMPTY);
  if (!zipFitsLimits(entries)) return fail(413, MSG_BACKUP_TOO_BIG);

  const last = root.split("/").pop() ?? "Estudo";
  const fileName = `${last} - backup ${todayIso()}.zip`;
  return new Response(createZipStream(entries), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  });
}
