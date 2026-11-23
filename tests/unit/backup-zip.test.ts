import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectBackupEntries,
  createZipStream,
  zipFitsLimits,
  zipRootName,
  type BackupEntry,
} from "@/features/estudo/backup-zip";

type ZipItem = { name: string; flags: number; data: Buffer; crc: number };

/** Leitor mínimo: EOCD → diretório central → cabeçalho local de cada entrada (método STORE). */
function readZip(zip: Buffer): ZipItem[] {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = zip.readUInt16LE(eocd + 10);
  let offset = zip.readUInt32LE(eocd + 16);
  const items: ZipItem[] = [];
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
    const flags = zip.readUInt16LE(offset + 8);
    expect(zip.readUInt16LE(offset + 10)).toBe(0);
    const crc = zip.readUInt32LE(offset + 16);
    const size = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    const local = zip.readUInt32LE(offset + 42);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const localName = zip.readUInt16LE(local + 26);
    const localExtra = zip.readUInt16LE(local + 28);
    const start = local + 30 + localName + localExtra;
    items.push({ name, flags, crc, data: zip.subarray(start, start + size) });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return items;
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "studyflow-backup-"));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function put(relative: string, content: string | Buffer) {
  const file = path.join(dir, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

describe("zipRootName", () => {
  it("dentro da pasta base: o caminho relativo com /", () => {
    expect(zipRootName("C:\\StudyFlow\\Sandro\\Aprend", "C:\\StudyFlow")).toBe("Sandro/Aprend");
    expect(zipRootName("/var/lib/studyflow/Ana/Calc", "/var/lib/studyflow")).toBe("Ana/Calc");
  });

  it("fora da pasta base (ou igual a ela): o último segmento", () => {
    expect(zipRootName("D:\\Outros\\Física", "C:\\StudyFlow")).toBe("Física");
    expect(zipRootName("/srv/x/Calc", "/var/lib/studyflow")).toBe("Calc");
    expect(zipRootName("C:\\StudyFlow", "C:\\StudyFlow")).toBe("StudyFlow");
  });
});

describe("collectBackupEntries", () => {
  it("lista tudo recursivamente, em ordem, sob a raiz, sem os .tmp", async () => {
    await put("imagens/a.png", "png");
    await put("audios/c1.mp3", "mp3");
    await put("audios/c1.json", "{}");
    await put("audios/c1.mp3.abc.tmp", "parcial");
    await put("Cálculo/foto 1.png", "foto");
    const entries = await collectBackupEntries(dir, "Ana/Calc");
    expect(entries.map((entry) => entry.name)).toEqual([
      "Ana/Calc/Cálculo/foto 1.png",
      "Ana/Calc/audios/c1.json",
      "Ana/Calc/audios/c1.mp3",
      "Ana/Calc/imagens/a.png",
    ]);
    expect(entries[2].size).toBe(3);
    expect(entries[2].file).toBe(path.join(dir, "audios", "c1.mp3"));
  });

  it("pasta inexistente: lista vazia", async () => {
    expect(await collectBackupEntries(path.join(dir, "nao-existe"), "x")).toEqual([]);
  });

  it("erro ao ler uma subpasta: falha em vez de um backup incompleto", async () => {
    await put("imagens/a.png", "png");
    const original = fs.readdir;
    const spy = vi.spyOn(fs, "readdir").mockImplementation((async (target: string, options: unknown) => {
      if (String(target).endsWith("imagens")) throw Object.assign(new Error("acesso negado"), { code: "EACCES" });
      return original(target, options as never);
    }) as typeof fs.readdir);
    try {
      await expect(collectBackupEntries(dir, "x")).rejects.toThrow("acesso negado");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("zipFitsLimits", () => {
  const entry = (size: number): BackupEntry => ({ name: "a", file: "a", size, mtime: new Date() });

  it("aceita o normal e recusa acima de 65 535 entradas ou de 4 GB", () => {
    expect(zipFitsLimits([entry(10), entry(20)])).toBe(true);
    expect(zipFitsLimits(Array.from({ length: 65_536 }, () => entry(1)))).toBe(false);
    expect(zipFitsLimits([entry(0xffffffff)])).toBe(false);
  });
});

describe("createZipStream", () => {
  it("gera um zip com os bytes, o CRC e os nomes UTF-8 de cada arquivo", async () => {
    const binary = Buffer.from([0, 1, 2, 250, 255]);
    await put("imagens/a.png", binary);
    await put("Cálculo/foto 1.png", "olá");
    const entries = await collectBackupEntries(dir, "Ana/Calc");
    const items = readZip(await readAll(createZipStream(entries)));
    expect(items.map((item) => item.name)).toEqual(["Ana/Calc/Cálculo/foto 1.png", "Ana/Calc/imagens/a.png"]);
    expect(items[0].data.toString("utf8")).toBe("olá");
    expect(items[1].data.equals(binary)).toBe(true);
    for (const item of items) {
      expect(item.flags & 0x0800).toBe(0x0800);
      expect(item.crc).toBe(zlib.crc32(item.data));
    }
  });

  it("arquivo maior que um pedaço de leitura: bytes e CRC iguais", async () => {
    const big = Buffer.alloc(3 * 1024 * 1024 + 17);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
    await put("audios/longo.mp3", big);
    const items = readZip(await readAll(createZipStream(await collectBackupEntries(dir, "x"))));
    expect(items[0].data.equals(big)).toBe(true);
    expect(items[0].crc).toBe(zlib.crc32(big));
  });

  it("arquivo que muda de tamanho depois da listagem: o stream falha", async () => {
    await put("audios/c1.mp3", "curto");
    const entries = await collectBackupEntries(dir, "x");
    await put("audios/c1.mp3", "agora bem mais comprido");
    await expect(readAll(createZipStream(entries))).rejects.toThrow();
  });

  it("lista vazia: zip válido sem entradas", async () => {
    expect(readZip(await readAll(createZipStream([])))).toEqual([]);
  });

  it("arquivo que some depois da listagem: o stream falha", async () => {
    await put("imagens/a.png", "png");
    const entries = await collectBackupEntries(dir, "x");
    await fs.rm(path.join(dir, "imagens", "a.png"));
    await expect(readAll(createZipStream(entries))).rejects.toThrow();
  });
});
