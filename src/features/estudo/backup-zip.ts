// Backup da pasta do Estudo em zip (só para o servidor). Zip simples (sem ZIP64), método STORE: imagens e
// MP3 já vêm comprimidos. Cada arquivo é lido em pedaços de 1 MB (uma passada para o CRC, outra para os
// dados): nem a pasta nem um arquivo grande ficam inteiros na memória.
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { flavorOf, isInsideFolder, normalizeFolderPath } from "./folder-path";

export type BackupEntry = {
  /** Caminho dentro do zip, com `/`. */
  name: string;
  /** Caminho do arquivo no disco. */
  file: string;
  size: number;
  mtime: Date;
};

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;
const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
const UTF8_FLAG = 0x0800;
const VERSION = 20;
const CHUNK = 1024 * 1024;

function segments(folder: string): string[] {
  const separator = flavorOf(folder) === "posix" ? "/" : "\\";
  return folder.split(separator).filter((segment) => segment !== "");
}

/**
 * Raiz do zip: `folder` relativo a `base` (ex.: `Sandro/AprendizaMaquina`), para extrair na pasta base e
 * reproduzir as pastas; fora da base (ou igual a ela), só o último segmento de `folder`.
 */
export function zipRootName(folder: string, base: string): string {
  const target = normalizeFolderPath(folder);
  const root = normalizeFolderPath(base);
  const folderSegments = segments(target.ok ? target.path : folder);
  if (target.ok && root.ok && isInsideFolder(root.path, target.path)) {
    const relative = folderSegments.slice(segments(root.path).length);
    if (relative.length > 0) return relative.join("/");
  }
  return folderSegments[folderSegments.length - 1] ?? "Estudo";
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * Arquivos comuns da pasta (recursivo), em ordem, sem links e sem `*.tmp`. Pasta inexistente → `[]`; qualquer
 * outro erro de leitura (inclusive numa subpasta) lança, para nunca sair um backup incompleto. Para de listar
 * logo depois de passar de 65 535 arquivos (o `zipFitsLimits` recusa a lista).
 */
export async function collectBackupEntries(folder: string, root: string): Promise<BackupEntry[]> {
  const result: BackupEntry[] = [];
  async function walk(dir: string, prefix: string, isRoot: boolean): Promise<void> {
    let items: import("node:fs").Dirent[];
    try {
      items = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (isRoot && isMissing(error)) return;
      throw error;
    }
    for (const item of items) {
      if (result.length > MAX_ENTRIES) return;
      const file = path.join(dir, item.name);
      const name = `${prefix}/${item.name}`;
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) {
        await walk(file, name, false);
      } else if (item.isFile() && !item.name.endsWith(".tmp")) {
        const stat = await fs.lstat(file).catch(() => null);
        if (stat?.isFile()) result.push({ name, file, size: stat.size, mtime: stat.mtime });
      }
    }
  }
  await walk(folder, root, true);
  return result.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Cabe num zip simples? Conta os dados e os cabeçalhos (local e central) de cada entrada. */
export function zipFitsLimits(entries: BackupEntry[]): boolean {
  if (entries.length > MAX_ENTRIES) return false;
  let total = END_RECORD;
  for (const entry of entries) {
    const nameLength = Buffer.byteLength(entry.name, "utf8");
    total += entry.size + LOCAL_HEADER + CENTRAL_HEADER + 2 * nameLength;
    if (total > MAX_BYTES) return false;
  }
  return true;
}

/** Data e hora no formato do MS-DOS (hora local; antes de 1980 vira 1980-01-01). */
function dosDateTime(date: Date): { time: number; day: number } {
  if (date.getFullYear() < 1980) return { time: 0, day: (1 << 5) | 1 };
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/** Lê `file` em pedaços; falha se o tamanho não for o da listagem (o arquivo mudou no meio). */
async function* readChunks(file: string, size: number): AsyncGenerator<Buffer> {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(Math.min(CHUNK, Math.max(size, 1)));
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > size) break;
      yield Buffer.from(buffer.subarray(0, bytesRead));
    }
    if (total !== size) throw new Error(`O arquivo ${file} mudou durante o backup.`);
  } finally {
    await handle.close();
  }
}

async function crcOf(file: string, size: number): Promise<number> {
  let crc = 0;
  for await (const chunk of readChunks(file, size)) crc = zlib.crc32(chunk, crc);
  return crc;
}

type Written = { name: Buffer; crc: number; size: number; offset: number; time: number; day: number };

function localHeader(entry: Written): Buffer {
  const header = Buffer.alloc(LOCAL_HEADER);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(VERSION, 4);
  header.writeUInt16LE(UTF8_FLAG, 6);
  header.writeUInt16LE(0, 8); // STORE
  header.writeUInt16LE(entry.time, 10);
  header.writeUInt16LE(entry.day, 12);
  header.writeUInt32LE(entry.crc, 14);
  header.writeUInt32LE(entry.size, 18);
  header.writeUInt32LE(entry.size, 22);
  header.writeUInt16LE(entry.name.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, entry.name]);
}

function centralHeader(entry: Written): Buffer {
  const header = Buffer.alloc(CENTRAL_HEADER);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(VERSION, 4);
  header.writeUInt16LE(VERSION, 6);
  header.writeUInt16LE(UTF8_FLAG, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(entry.time, 12);
  header.writeUInt16LE(entry.day, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(entry.size, 20);
  header.writeUInt32LE(entry.size, 24);
  header.writeUInt16LE(entry.name.length, 28);
  // campos extra, comentário, disco, atributos internos e externos: zero
  header.writeUInt32LE(entry.offset, 42);
  return Buffer.concat([header, entry.name]);
}

function endRecord(count: number, size: number, offset: number): Buffer {
  const record = Buffer.alloc(END_RECORD);
  record.writeUInt32LE(0x06054b50, 0);
  record.writeUInt16LE(count, 8);
  record.writeUInt16LE(count, 10);
  record.writeUInt32LE(size, 12);
  record.writeUInt32LE(offset, 16);
  return record;
}

/** O zip como stream: cabeçalho local + dados de cada arquivo e, no fim, o diretório central. */
export function createZipStream(entries: BackupEntry[]): ReadableStream<Uint8Array> {
  async function* parts(): AsyncGenerator<Buffer> {
    const written: Written[] = [];
    let offset = 0;
    for (const entry of entries) {
      const { time, day } = dosDateTime(entry.mtime);
      const item: Written = {
        name: Buffer.from(entry.name, "utf8"),
        crc: await crcOf(entry.file, entry.size),
        size: entry.size,
        offset,
        time,
        day,
      };
      const header = localHeader(item);
      if (offset + header.length + entry.size > MAX_BYTES) throw new Error("O zip passou de 4 GB.");
      written.push(item);
      offset += header.length + entry.size;
      yield header;
      // A segunda leitura confere o tamanho de novo; um conteúdo trocado entre as passadas muda o CRC, e o
      // descompactador acusa o erro.
      yield* readChunks(entry.file, entry.size);
    }
    const central = Buffer.concat(written.map(centralHeader));
    yield central;
    yield endRecord(written.length, central.length, offset);
  }
  const iterator = parts();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(new Uint8Array(value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
}
