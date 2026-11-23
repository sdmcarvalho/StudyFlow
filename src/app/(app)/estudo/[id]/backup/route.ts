// Backup da pasta do Estudo: `GET` devolve um zip com tudo o que há nela, com os caminhos a partir da pasta base
// (extrair na pasta base reproduz as pastas). Só para o dono do Estudo.
import { collectBackupEntries, createZipStream, zipFitsLimits, zipRootName } from "@/features/estudo/backup-zip";
import { normalizeFolderPath } from "@/features/estudo/folder-path";
import { isFolderAllowed, userRoot } from "@/features/estudo/folder-scope";
import { baseFolder } from "@/features/estudo/folders";
import { isForeignPath } from "@/features/estudo/path-api";
import { getStudyFolder } from "@/features/estudo/queries";
import { authErrorResponse, SESSION_EXPIRED_MESSAGE } from "@/lib/auth-response";
import { getCurrentUser } from "@/lib/current-user";
import { todayIso } from "@/lib/dates";

export const MSG_BACKUP_FOLDER = "Defina uma pasta válida para fazer o backup";
export const MSG_BACKUP_FOREIGN =
  "A pasta deste Estudo é de outro sistema operacional; faça o backup pelo servidor onde ela está.";
export const MSG_BACKUP_EMPTY = "A pasta deste Estudo ainda não tem arquivos.";
export const MSG_BACKUP_OUTSIDE =
  "A pasta deste Estudo fica fora da sua pasta de usuário; mova-a para dentro dela para fazer o backup.";
export const MSG_BACKUP_READ = "Não foi possível ler a pasta do Estudo para o backup.";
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

  // Só dentro da pasta do usuário (com os links resolvidos): um registro antigo apontando para a pasta base, ou
  // para `/`, levaria os arquivos de todos os usuários.
  const user = await getCurrentUser();
  if (!user) return fail(401, SESSION_EXPIRED_MESSAGE);
  if (!(await isFolderAllowed(userRoot(user), folder.path))) return fail(400, MSG_BACKUP_OUTSIDE);

  const root = zipRootName(folder.path, baseFolder());
  let entries: Awaited<ReturnType<typeof collectBackupEntries>>;
  try {
    entries = await collectBackupEntries(folder.path, root);
  } catch (error) {
    console.error("Backup: falha ao ler a pasta do Estudo.", error);
    return fail(500, MSG_BACKUP_READ);
  }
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
