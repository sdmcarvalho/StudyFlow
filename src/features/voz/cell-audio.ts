// Áudio da narração de cada célula, guardado na pasta do Estudo: `<pasta>/audios/<id>.mp3` e, ao lado,
// `<id>.json` com `{ hash, geradoEm }` (o hash do texto falado diz se a narração está desatualizada). Só para o
// servidor. O id só entra no caminho se casar com `CELL_ID` (quem chama confere também se ele existe no Estudo).
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { joinFolder } from "@/features/estudo/folder-path";
import { ensureFolder } from "@/features/estudo/folders";
import type { CellAudioMeta } from "./cell-audio-types";

export type { CellAudioMeta };

export const CELL_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function audiosDir(folder: string): string {
  return joinFolder(folder, "audios");
}

function fileFor(folder: string, cellId: string, extension: ".mp3" | ".json"): string | null {
  return CELL_ID.test(cellId) ? joinFolder(audiosDir(folder), `${cellId}${extension}`) : null;
}

/** Grava por arquivo temporário + rename: quem lê nunca vê um arquivo pela metade. */
async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temp, data);
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/** Grava (ou substitui) o áudio da célula. Lança `Error` para id inválido ou pasta que não pode ser criada. */
export async function writeCellAudio(
  folder: string,
  cellId: string,
  mp3: Buffer,
  hash: string,
  now: Date = new Date(),
): Promise<CellAudioMeta> {
  const mp3File = fileFor(folder, cellId, ".mp3");
  const jsonFile = fileFor(folder, cellId, ".json");
  if (!mp3File || !jsonFile) throw new Error("Id de célula inválido.");
  if (!(await ensureFolder(audiosDir(folder)))) throw new Error("Não foi possível criar a pasta de áudios.");
  const geradoEm = now.toISOString();
  // O MP3 primeiro: o .json é o que faz o áudio aparecer na lista.
  await writeAtomic(mp3File, mp3);
  await writeAtomic(jsonFile, JSON.stringify({ hash, geradoEm }));
  return { cellId, hash, geradoEm };
}

async function exists(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Áudios com `.json` válido e o `.mp3` ao lado. Pasta ausente (ou ilegível) → lista vazia. */
export async function listCellAudios(folder: string): Promise<CellAudioMeta[]> {
  let names: string[];
  try {
    names = await fs.readdir(audiosDir(folder));
  } catch {
    return [];
  }
  const result: CellAudioMeta[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith(".json")) continue;
    const cellId = name.slice(0, -".json".length);
    const jsonFile = fileFor(folder, cellId, ".json");
    const mp3File = fileFor(folder, cellId, ".mp3");
    if (!jsonFile || !mp3File || !(await exists(mp3File))) continue;
    try {
      const data: unknown = JSON.parse(await fs.readFile(jsonFile, "utf8"));
      const { hash, geradoEm } = (data ?? {}) as Record<string, unknown>;
      if (typeof hash === "string" && typeof geradoEm === "string") result.push({ cellId, hash, geradoEm });
    } catch {
      // .json quebrado: fica de fora (narrar de novo o substitui)
    }
  }
  return result;
}

/** Bytes do MP3 da célula, ou `null` (id inválido ou arquivo ausente). */
export async function readCellAudio(folder: string, cellId: string): Promise<Buffer | null> {
  const file = fileFor(folder, cellId, ".mp3");
  if (!file) return null;
  try {
    return await fs.readFile(file);
  } catch {
    return null;
  }
}
