import { afterEach, describe, expect, it, vi } from "vitest";

import type { Cell } from "@/features/estudo/content-schema";
import {
  addCellAfter,
  ensureAtLeastOne,
  moveCell,
  newCellId,
  removeCell,
  restoreCell,
  splitCell,
  updateCellText,
} from "@/features/estudo/editor/cells";

function cells(...ids: string[]): Cell[] {
  return ids.map((id) => ({ id, texto: `texto ${id}` }));
}

function ids(list: Cell[]): string[] {
  return list.map((cell) => cell.id);
}

const NOW = "2026-11-22T20:52:31.123Z";

describe("newCellId", () => {
  it("gera ids únicos e não vazios", () => {
    const a = newCellId();
    const b = newCellId();
    expect(a).not.toBe("");
    expect(a).not.toBe(b);
  });

  describe("sem crypto.randomUUID (página fora de localhost, em http)", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("usa crypto.getRandomValues e gera ids no formato UUID v4, únicos e não vazios", () => {
      const real = globalThis.crypto;
      vi.stubGlobal("crypto", { getRandomValues: real.getRandomValues.bind(real) });
      expect(globalThis.crypto.randomUUID).toBeUndefined();

      const generated = Array.from({ length: 200 }, () => newCellId());
      for (const id of generated) {
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      }
      expect(new Set(generated).size).toBe(generated.length);
    });
  });
});

describe("ensureAtLeastOne", () => {
  it("transforma lista vazia em uma célula vazia", () => {
    const result = ensureAtLeastOne([], "novo", NOW);
    expect(result).toEqual([{ id: "novo", texto: "", criadaEm: NOW, alteradaEm: NOW }]);
  });

  it("a célula criada nasce com a mesma data de criação e de alteração", () => {
    const [cell] = ensureAtLeastOne([], "novo", NOW);
    expect(cell.criadaEm).toBe(cell.alteradaEm);
  });

  it("devolve a lista igual quando já tem itens", () => {
    const list = cells("a", "b");
    expect(ensureAtLeastOne(list, "novo", NOW)).toEqual(list);
  });
});

describe("addCellAfter", () => {
  it("insere logo depois do id dado, com as datas de agora", () => {
    const result = addCellAfter(cells("a", "b", "c"), "a", "x", NOW);
    expect(ids(result)).toEqual(["a", "x", "b", "c"]);
    expect(result[1]).toEqual({ id: "x", texto: "", criadaEm: NOW, alteradaEm: NOW });
  });

  it("insere depois da última", () => {
    expect(ids(addCellAfter(cells("a", "b"), "b", "x", NOW))).toEqual(["a", "b", "x"]);
  });

  it("adiciona no fim quando o id não existe", () => {
    expect(ids(addCellAfter(cells("a", "b"), "zzz", "x", NOW))).toEqual(["a", "b", "x"]);
  });

  it("não muta o array original", () => {
    const list = cells("a", "b");
    const snapshot = structuredClone(list);
    addCellAfter(list, "a", "x", NOW);
    expect(list).toEqual(snapshot);
  });
});

describe("removeCell", () => {
  it("remove do meio e informa célula e índice", () => {
    const list = cells("a", "b", "c");
    const { cells: result, removed } = removeCell(list, "b", "novo", NOW);
    expect(ids(result)).toEqual(["a", "c"]);
    expect(removed).toEqual({ cell: { id: "b", texto: "texto b" }, index: 1 });
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });

  it("remover a última célula restante deixa uma célula vazia com o newId", () => {
    const { cells: result, removed } = removeCell(cells("a"), "a", "novo", NOW);
    expect(result).toEqual([{ id: "novo", texto: "", criadaEm: NOW, alteradaEm: NOW }]);
    expect(removed).toEqual({ cell: { id: "a", texto: "texto a" }, index: 0 });
  });

  it("id inexistente devolve removed null e a lista igual", () => {
    const list = cells("a", "b");
    const { cells: result, removed } = removeCell(list, "zzz", "novo", NOW);
    expect(removed).toBeNull();
    expect(result).toEqual(list);
  });
});

describe("restoreCell", () => {
  it("devolve a célula à posição original", () => {
    const result = restoreCell(cells("a", "c"), {
      cell: { id: "b", texto: "texto b" },
      index: 1,
    });
    expect(ids(result)).toEqual(["a", "b", "c"]);
  });

  it("coloca no fim quando o índice passa do tamanho", () => {
    const result = restoreCell(cells("a"), {
      cell: { id: "b", texto: "texto b" },
      index: 9,
    });
    expect(ids(result)).toEqual(["a", "b"]);
  });

  it("não muta o array original", () => {
    const list = cells("a", "c");
    restoreCell(list, { cell: { id: "b", texto: "" }, index: 1 });
    expect(ids(list)).toEqual(["a", "c"]);
  });
});

describe("moveCell", () => {
  it("move do início para o fim", () => {
    expect(ids(moveCell(cells("a", "b", "c"), 0, 2))).toEqual(["b", "c", "a"]);
  });

  it("move do fim para o início", () => {
    expect(ids(moveCell(cells("a", "b", "c"), 2, 0))).toEqual(["c", "a", "b"]);
  });

  it("devolve a lista igual para índices iguais ou fora do intervalo", () => {
    const list = cells("a", "b", "c");
    expect(moveCell(list, 1, 1)).toEqual(list);
    expect(moveCell(list, -1, 1)).toEqual(list);
    expect(moveCell(list, 0, 3)).toEqual(list);
    expect(moveCell(list, 3, 0)).toEqual(list);
  });

  it("não muta o array original", () => {
    const list = cells("a", "b", "c");
    moveCell(list, 0, 2);
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });
});

describe("updateCellText", () => {
  it("altera só a célula do id e marca a data de alteração", () => {
    const list = cells("a", "b");
    const result = updateCellText(list, "b", "novo texto", NOW);
    expect(result).toEqual([
      { id: "a", texto: "texto a" },
      { id: "b", texto: "novo texto", alteradaEm: NOW },
    ]);
    expect(list[1].texto).toBe("texto b");
  });

  it("não inventa data de criação para célula antiga sem data", () => {
    const [cell] = updateCellText(cells("a"), "a", "novo", NOW);
    expect(cell.criadaEm).toBeUndefined();
    expect(cell.alteradaEm).toBe(NOW);
  });

  it("id inexistente não altera nada", () => {
    const list = cells("a", "b");
    expect(updateCellText(list, "zzz", "x", NOW)).toEqual(list);
  });
});

describe("splitCell", () => {
  it("mantém o início na célula e move o resto para uma nova logo abaixo", () => {
    const cells: Cell[] = [{ id: "a", texto: "um\ndois", fixada: true }, { id: "z", texto: "fim" }];
    expect(splitCell(cells, "a", 3, "n", NOW)).toEqual([
      { id: "a", texto: "um", fixada: true, alteradaEm: NOW },
      { id: "n", texto: "dois", criadaEm: NOW, alteradaEm: NOW },
      { id: "z", texto: "fim" },
    ]);
  });

  it("id inexistente não muda nada", () => {
    const cells: Cell[] = [{ id: "a", texto: "x" }];
    expect(splitCell(cells, "b", 0, "n", NOW)).toBe(cells);
  });
});
