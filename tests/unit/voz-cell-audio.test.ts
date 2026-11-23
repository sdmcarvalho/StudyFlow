// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { audiosDir, listCellAudios, readCellAudio, writeCellAudio } from "@/features/voz/cell-audio";

let folder: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "studyflow-cell-audio-"));
});

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true });
});

const NOW = new Date("2026-11-23T10:00:00.000Z");

describe("cell-audio", () => {
  it("grava o MP3 e o .json, lista e lê", async () => {
    const meta = await writeCellAudio(folder, "c1", Buffer.from("ID3a"), "h", NOW);
    expect(meta).toEqual({ cellId: "c1", hash: "h", geradoEm: "2026-11-23T10:00:00.000Z" });
    expect(await listCellAudios(folder)).toEqual([meta]);
    expect((await readCellAudio(folder, "c1"))?.toString()).toBe("ID3a");
    expect(JSON.parse(await fs.readFile(path.join(audiosDir(folder), "c1.json"), "utf8"))).toEqual({
      hash: "h",
      geradoEm: "2026-11-23T10:00:00.000Z",
    });
  });

  it("gravar de novo substitui, sem sobrar temporário", async () => {
    await writeCellAudio(folder, "c1", Buffer.from("velho"), "h1", NOW);
    await writeCellAudio(folder, "c1", Buffer.from("novo"), "h2", new Date("2026-11-23T11:00:00.000Z"));
    expect((await readCellAudio(folder, "c1"))?.toString()).toBe("novo");
    expect(await listCellAudios(folder)).toEqual([{ cellId: "c1", hash: "h2", geradoEm: "2026-11-23T11:00:00.000Z" }]);
    expect((await fs.readdir(audiosDir(folder))).sort()).toEqual(["c1.json", "c1.mp3"]);
  });

  it("id inválido é recusado e nada é criado", async () => {
    for (const id of ["../x", "a/b", "a.b", "", "x".repeat(65)]) {
      await expect(writeCellAudio(folder, id, Buffer.from("x"), "h", NOW)).rejects.toThrow();
      expect(await readCellAudio(folder, id)).toBeNull();
    }
    expect(await fs.readdir(folder)).toEqual([]);
  });

  it(".json sem o .mp3 e .json quebrado não entram na lista", async () => {
    await writeCellAudio(folder, "ok", Buffer.from("x"), "h", NOW);
    await fs.writeFile(path.join(audiosDir(folder), "sem-mp3.json"), JSON.stringify({ hash: "h", geradoEm: "x" }));
    await fs.writeFile(path.join(audiosDir(folder), "quebrado.json"), "{");
    await fs.writeFile(path.join(audiosDir(folder), "quebrado.mp3"), "x");
    expect((await listCellAudios(folder)).map((m) => m.cellId)).toEqual(["ok"]);
  });

  it("pasta sem audios lista vazio e não lê nada", async () => {
    expect(await listCellAudios(folder)).toEqual([]);
    expect(await readCellAudio(folder, "c1")).toBeNull();
    expect(await listCellAudios(path.join(folder, "nao-existe"))).toEqual([]);
  });
});
