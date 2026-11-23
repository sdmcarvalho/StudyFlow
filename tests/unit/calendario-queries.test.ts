// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => import("./helpers/next-headers"));

import { listMonthEvents } from "@/features/calendario/queries";
import { getCurrentUserId } from "@/lib/current-user";
import { db } from "@/lib/db";
import { toIsoDate } from "@/lib/dates";
import { createTestUser, signInAs, signOut } from "./helpers/auth";

/** Meio-dia local: o dia do calendário não depende do fuso. */
const at = (day: number, month = 10, year = 2026) => new Date(year, month, day, 12).toISOString();
const day = (value: Date) => toIsoDate(value);

async function insert(
  userId: string,
  descricao: string,
  cells: unknown[],
  dates: { createdAt?: Date; updatedAt?: Date } = {},
) {
  return db.studyRecord.create({
    data: {
      userId,
      descricao,
      pasta: `C:\\Estudos\\${descricao}`,
      dataInicial: "2026-08-04",
      conteudo: JSON.stringify(cells),
      ...dates,
    },
  });
}

beforeEach(async () => {
  await db.studyRecord.deleteMany();
  await db.session.deleteMany();
  await db.user.deleteMany();
  signOut();
  await signInAs(await createTestUser());
});

describe("listMonthEvents", () => {
  it("lista criação e alteração do mês, com descrição, número e primeira linha", async () => {
    const userId = await getCurrentUserId();
    await insert(userId, "Aprendizado de Máquinas - COM410 - Turma 001", [
      { id: "a", texto: "# Aula 1\n\n2. Conhecer os diferentes tipos de aprendizado;", criadaEm: at(2), alteradaEm: at(22) },
      { id: "b", texto: "Glossário\nModelo", criadaEm: at(3), alteradaEm: at(3) },
    ]);
    await insert(userId, "Física", [{ id: "c", texto: "", criadaEm: at(22), alteradaEm: at(22) }]);
    // Outubro fica de fora.
    await insert(userId, "Química", [{ id: "d", texto: "Fora do mês", criadaEm: at(30, 9), alteradaEm: at(30, 9) }]);

    const events = await listMonthEvents(2026, 10);

    expect(events.map((event) => [event.date, event.studyDescricao, event.cellNumber, event.preview])).toEqual([
      ["2026-11-02", "Aprendizado de Máquinas - COM410 - Turma 001", 1, "Aula 1"],
      ["2026-11-03", "Aprendizado de Máquinas - COM410 - Turma 001", 2, "Glossário"],
      ["2026-11-22", "Aprendizado de Máquinas - COM410 - Turma 001", 1, "Aula 1"],
      ["2026-11-22", "Física", 1, ""],
    ]);
  });

  it("célula criada e alterada no mesmo dia aparece uma vez só", async () => {
    const userId = await getCurrentUserId();
    await insert(userId, "Física", [{ id: "a", texto: "x", criadaEm: at(5), alteradaEm: at(5) }]);

    const events = await listMonthEvents(2026, 10);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ date: "2026-11-05", cellNumber: 1 });
  });

  it("células antigas sem data usam as datas do Estudo", async () => {
    const userId = await getCurrentUserId();
    const createdAt = new Date(2026, 11, 1, 12);
    const updatedAt = new Date(2026, 11, 1, 13);
    const record = await insert(userId, "Legado", [{ id: "a", texto: "texto antigo" }], { createdAt, updatedAt });

    const events = await listMonthEvents(2026, 11);
    expect(events).toEqual([
      {
        date: day(updatedAt),
        studyId: record.id,
        studyDescricao: "Legado",
        cellId: "a",
        cellNumber: 1,
        preview: "texto antigo",
      },
    ]);
  });

  it("ignora Estudo excluído e Estudo de outro usuário", async () => {
    const userId = await getCurrentUserId();
    const deleted = await insert(userId, "Excluído", [{ id: "a", texto: "x", criadaEm: at(5), alteradaEm: at(5) }]);
    await db.studyRecord.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });

    const other = await db.user.create({ data: { name: "Outro" } });
    await insert(other.id, "Alheio", [{ id: "b", texto: "y", criadaEm: at(5), alteradaEm: at(5) }]);

    expect(await listMonthEvents(2026, 10)).toEqual([]);
  });

  it("mês ou ano inválido devolve lista vazia sem consultar o banco", async () => {
    for (const [year, month] of [
      [2026, 12],
      [2026, -1],
      [1800, 0],
      [2101, 0],
      [2026.5, 1],
      [Number.NaN, 0],
    ]) {
      expect(await listMonthEvents(year, month)).toEqual([]);
    }
  });
});