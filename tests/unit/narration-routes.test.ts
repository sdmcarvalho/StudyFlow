// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => import("./helpers/next-headers"));
vi.setConfig({ testTimeout: 30_000 });

import { GET as getAudio, POST as postNarrate } from "@/app/(app)/estudo/[id]/audios/[cellId]/route";
import { GET as getList } from "@/app/(app)/estudo/[id]/audios/route";
import { speechHash } from "@/features/voz/narration-hash";
import { _resetJobsForTests } from "@/features/voz/jobs";
import { db } from "@/lib/db";
import { createTestUser, signInAs, signOut } from "./helpers/auth";

const HOST = "localhost:3000";
type Person = Awaited<ReturnType<typeof createTestUser>>;

let base: string;
let counter = 0;
let userA: Person;
let userB: Person;
let savedEnv: Record<string, string | undefined>;
const ENV_KEYS = ["STUDYFLOW_VOZ_ENGINE", "STUDYFLOW_VOZ_DIR"];

const CELLS = [
  { id: "c1", texto: "Primeira célula." },
  { id: "c2", texto: "Segunda célula com texto." },
  { id: "c3", texto: "![só imagem](foto.png)" },
];

beforeAll(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "studyflow-narration-"));
});

afterAll(async () => {
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(async () => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.STUDYFLOW_VOZ_ENGINE = "fake";
  process.env.STUDYFLOW_VOZ_DIR = path.join(base, `voz${++counter}`);
  _resetJobsForTests();
  await db.schedule.deleteMany();
  await db.cardResult.deleteMany();
  await db.card.deleteMany();
  await db.studyRecord.deleteMany();
  await db.voiceSettings.deleteMany();
  await db.session.deleteMany();
  await db.user.deleteMany();
  signOut();
  userA = await createTestUser({ name: "Ana" });
  userB = await createTestUser({ name: "Beto" });
  await signInAs(userA);
  return () => {
    _resetJobsForTests();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  };
});

async function createStudy(user: Person, options: { pasta?: string } = {}) {
  const pasta = options.pasta ?? path.join(base, `Estudo${++counter}`);
  const record = await db.studyRecord.create({
    data: {
      userId: user.id,
      descricao: "Estudo de voz",
      pasta,
      dataInicial: "2026-11-23",
      conteudo: JSON.stringify(CELLS),
    },
  });
  return { id: record.id, pasta };
}

function req(urlPath: string, method = "GET", origin?: string) {
  const headers = new Headers({ host: HOST });
  if (method === "POST") headers.set("content-type", "application/json");
  headers.set("origin", origin ?? `http://${HOST}`);
  return new Request(`http://${HOST}${urlPath}`, { method, headers, body: method === "POST" ? "{}" : undefined });
}

const narrate = (id: string, cellId: string, origin?: string) =>
  postNarrate(req(`/estudo/${id}/audios/${cellId}`, "POST", origin), { params: Promise.resolve({ id, cellId }) });
const audio = (id: string, cellId: string, query = "") =>
  getAudio(req(`/estudo/${id}/audios/${cellId}${query}`), { params: Promise.resolve({ id, cellId }) });
const list = (id: string) => getList(req(`/estudo/${id}/audios`), { params: Promise.resolve({ id }) });

describe("narração da célula: rotas", () => {
  it("narra, grava, lista e serve o MP3; ?baixar=1 traz o nome", async () => {
    const study = await createStudy(userA);
    const response = await narrate(study.id, "c2");
    expect(response.status).toBe(200);
    const meta = (await response.json()) as { cellId: string; hash: string; geradoEm: string };
    expect(meta).toMatchObject({ cellId: "c2", hash: speechHash(CELLS[1].texto) });
    expect((await fs.readdir(path.join(study.pasta, "audios"))).sort()).toEqual(["c2.json", "c2.mp3"]);

    expect(await (await list(study.id)).json()).toEqual({ audios: [meta] });

    const mp3 = await audio(study.id, "c2");
    expect(mp3.status).toBe(200);
    expect(mp3.headers.get("content-type")).toBe("audio/mpeg");
    expect(mp3.headers.get("cache-control")).toBe("no-store");
    expect((await mp3.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const download = await audio(study.id, "c2", "?baixar=1");
    expect(download.headers.get("content-disposition")).toContain(
      "filename*=UTF-8''Estudo%20de%20voz%20-%20c%C3%A9lula%202.mp3",
    );
  });

  it("id de célula inválido ou fora do conteúdo: 404, sem arquivo", async () => {
    const study = await createStudy(userA);
    for (const cellId of ["..%2F..%2Fx", "../x", "a.b", "c9"]) {
      expect((await narrate(study.id, cellId)).status, cellId).toBe(404);
      expect((await audio(study.id, cellId)).status, cellId).toBe(404);
    }
    expect(await fs.readdir(study.pasta).catch(() => [])).toEqual([]);
  });

  it("Estudo de outro usuário: 404 nas três rotas", async () => {
    const study = await createStudy(userB);
    expect((await narrate(study.id, "c1")).status).toBe(404);
    expect((await audio(study.id, "c1")).status).toBe(404);
    expect((await list(study.id)).status).toBe(404);
  });

  it("Estudo sem pasta válida: narrar dá 400 e a lista vem vazia", async () => {
    const study = await createStudy(userA, { pasta: "pasta-relativa" });
    const response = await narrate(study.id, "c1");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "Defina uma pasta válida para guardar áudios" });
    expect(await (await list(study.id)).json()).toEqual({ audios: [] });
  });

  it("célula sem texto falável: 400", async () => {
    const study = await createStudy(userA);
    const response = await narrate(study.id, "c3");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "Esta célula não tem texto para narrar" });
  });

  it("POST de outra origem é recusado", async () => {
    const study = await createStudy(userA);
    expect((await narrate(study.id, "c1", "https://outro.example.com")).status).toBe(403);
  });

  it("sem áudio gerado: GET do MP3 dá 404", async () => {
    const study = await createStudy(userA);
    expect((await audio(study.id, "c1")).status).toBe(404);
  });
});
