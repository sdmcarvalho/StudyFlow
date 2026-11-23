// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => import("./helpers/next-headers"));
vi.mock("@/features/estudo/backup-zip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/estudo/backup-zip")>();
  return { ...actual, zipFitsLimits: vi.fn(actual.zipFitsLimits) };
});
vi.setConfig({ testTimeout: 30_000 });

import {
  GET,
  MSG_BACKUP_EMPTY,
  MSG_BACKUP_FOLDER,
  MSG_BACKUP_FOREIGN,
  MSG_BACKUP_OUTSIDE,
  MSG_BACKUP_TOO_BIG,
} from "@/app/(app)/estudo/[id]/backup/route";
import { zipFitsLimits } from "@/features/estudo/backup-zip";
import { todayIso } from "@/lib/dates";
import { db } from "@/lib/db";
import { createTestUser, signInAs, signOut } from "./helpers/auth";

type Person = Awaited<ReturnType<typeof createTestUser>>;

let base: string;
let userA: Person;
let userB: Person;
let savedBase: string | undefined;

beforeAll(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "studyflow-backup-route-"));
});

afterAll(async () => {
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(async () => {
  savedBase = process.env.STUDYFLOW_BASE_DIR;
  process.env.STUDYFLOW_BASE_DIR = base;
  vi.mocked(zipFitsLimits).mockClear();
  await db.schedule.deleteMany();
  await db.cardResult.deleteMany();
  await db.card.deleteMany();
  await db.studyRecord.deleteMany();
  await db.session.deleteMany();
  await db.user.deleteMany();
  signOut();
  userA = await createTestUser({ name: "Ana" });
  userB = await createTestUser({ name: "Beto" });
  await signInAs(userA);
  return () => {
    if (savedBase === undefined) delete process.env.STUDYFLOW_BASE_DIR;
    else process.env.STUDYFLOW_BASE_DIR = savedBase;
  };
});

async function createStudy(user: Person, pasta: string) {
  const record = await db.studyRecord.create({
    data: { userId: user.id, descricao: "Estudo", pasta, dataInicial: "2026-11-23", conteudo: "[]" },
  });
  return record.id;
}

function call(id: string) {
  return GET(new Request(`http://localhost:3000/estudo/${id}/backup`), { params: Promise.resolve({ id }) });
}

async function message(response: Response) {
  return ((await response.json()) as { message: string }).message;
}

describe("GET /estudo/[id]/backup", () => {
  it("o dono recebe o zip com os caminhos a partir da pasta base", async () => {
    const pasta = path.join(base, userA.folderName, "Aprend");
    await fs.mkdir(path.join(pasta, "imagens"), { recursive: true });
    await fs.writeFile(path.join(pasta, "imagens", "a.png"), "png");
    const id = await createStudy(userA, pasta);
    const response = await call(id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Disposition")).toBe(
      `attachment; filename*=UTF-8''Aprend%20-%20backup%20${todayIso()}.zip`,
    );
    const zip = Buffer.from(await response.arrayBuffer());
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.includes(Buffer.from(`${userA.folderName}/Aprend/imagens/a.png`))).toBe(true);
  });

  it("pasta fora da pasta do usuário (registro antigo apontando para a base): 400 e nada é lido", async () => {
    await fs.mkdir(path.join(base, userB.folderName, "Segredo"), { recursive: true });
    await fs.writeFile(path.join(base, userB.folderName, "Segredo", "x.txt"), "do Beto");
    const response = await call(await createStudy(userA, base));
    expect(response.status).toBe(400);
    expect(await message(response)).toBe(MSG_BACKUP_OUTSIDE);
  });

  it("outro usuário recebe 404 sem detalhes da pasta", async () => {
    const pasta = path.join(base, userA.folderName, "Privado");
    await fs.mkdir(pasta, { recursive: true });
    await fs.writeFile(path.join(pasta, "x.txt"), "x");
    const id = await createStudy(userA, pasta);
    await signInAs(userB);
    const response = await call(id);
    expect(response.status).toBe(404);
    expect(await message(response)).toBe("Registro não encontrado.");
  });

  it("sem sessão: 401", async () => {
    const id = await createStudy(userA, path.join(base, userA.folderName, "Sessao"));
    signOut();
    expect((await call(id)).status).toBe(401);
  });

  it("pasta inválida: 400", async () => {
    const id = await createStudy(userA, "Matemática");
    const response = await call(id);
    expect(response.status).toBe(400);
    expect(await message(response)).toBe(MSG_BACKUP_FOLDER);
  });

  it("pasta de outro sistema operacional: 400", async () => {
    const outra = process.platform === "win32" ? "/var/lib/studyflow/Ana/Calc" : "C:\\Estudos\\Calc";
    const id = await createStudy(userA, outra);
    const response = await call(id);
    expect(response.status).toBe(400);
    expect(await message(response)).toBe(MSG_BACKUP_FOREIGN);
  });

  it("pasta vazia ou inexistente: 404", async () => {
    const vazia = path.join(base, userA.folderName, "Vazia");
    await fs.mkdir(vazia, { recursive: true });
    for (const pasta of [vazia, path.join(base, userA.folderName, "NaoExiste")]) {
      const response = await call(await createStudy(userA, pasta));
      expect(response.status).toBe(404);
      expect(await message(response)).toBe(MSG_BACKUP_EMPTY);
    }
  });

  it("acima dos limites do zip: 413", async () => {
    const pasta = path.join(base, userA.folderName, "Grande");
    await fs.mkdir(pasta, { recursive: true });
    await fs.writeFile(path.join(pasta, "x.bin"), "x");
    vi.mocked(zipFitsLimits).mockReturnValueOnce(false);
    const response = await call(await createStudy(userA, pasta));
    expect(response.status).toBe(413);
    expect(await message(response)).toBe(MSG_BACKUP_TOO_BIG);
  });
});
