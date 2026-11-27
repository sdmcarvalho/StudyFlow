import { describe, expect, it } from "vitest";
import {
  HIGHLIGHT_LEVELS,
  findHighlights,
  highlightEdit,
  stripHighlights,
} from "@/features/estudo/grifo";

describe("HIGHLIGHT_LEVELS", () => {
  it("três níveis com nome e marcador", () => {
    expect(HIGHLIGHT_LEVELS.map((l) => [l.level, l.nome, l.marcador])).toEqual([
      [1, "Importante", "=="],
      [2, "Muito importante", "==!"],
      [3, "Essencial", "==!!"],
    ]);
  });
});

describe("findHighlights", () => {
  it("reconhece os três níveis", () => {
    expect(findHighlights("a ==x== b ==!y== ==!!z==").map((s) => s.level)).toEqual([1, 2, 3]);
  });
  it("offsets incluem marcadores; inner só o texto", () => {
    expect(findHighlights("==!ab==")[0]).toEqual({ start: 0, end: 7, innerStart: 3, innerEnd: 5, level: 2 });
  });
  it("comparações e escapes não são grifo", () => {
    expect(findHighlights("x == y")).toEqual([]);
    expect(findHighlights("\\==a==")).toEqual([]);
    expect(findHighlights("a===b===")).toEqual([]);
  });
  it("não atravessa linha", () => expect(findHighlights("==a\nb==")).toEqual([]));
  it("terceiro ! é texto", () =>
    expect(findHighlights("==!!!a==")[0]).toMatchObject({ level: 3, innerStart: 4 }));
  it("acha grifos em linhas diferentes com offsets do texto inteiro", () => {
    expect(findHighlights("a\n==b==")[0]).toMatchObject({ start: 2, end: 7 });
  });
  it("é linear em 200 000 caracteres", () => {
    const t0 = performance.now();
    findHighlights("==a".repeat(66_000));
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe("stripHighlights", () => {
  it("tira só marcadores pareados", () => {
    expect(stripHighlights("a ==x== e ==!!y==, x == y")).toBe("a x e y, x == y");
  });
  it("mantém escape e marcador sem par", () => {
    expect(stripHighlights("\\==a== e ==b")).toBe("\\==a== e ==b");
  });
});

describe("highlightEdit", () => {
  it("envolve a seleção (sem os espaços das bordas) e seleciona o miolo", () => {
    expect(highlightEdit("um texto bom", 3, 9, 2)).toEqual({ text: "um ==!texto== bom", selStart: 6, selEnd: 11 });
  });
  it("sem seleção insere marcadores vazios com o cursor no meio", () => {
    expect(highlightEdit("ab", 1, 1, 1)).toEqual({ text: "a====b", selStart: 3, selEnd: 3 });
  });
  it("troca o nível de um grifo que contém a seleção ou o cursor", () => {
    expect(highlightEdit("==texto==", 4, 4, 3).text).toBe("==!!texto==");
    expect(highlightEdit("==!texto==", 0, 10, 1).text).toBe("==texto==");
  });
  it("trocar o nível mantém a seleção sobre o miolo", () => {
    expect(highlightEdit("a ==x== b", 4, 5, 3)).toEqual({ text: "a ==!!x== b", selStart: 6, selEnd: 7 });
  });
  it("remover tira os marcadores do grifo; fora de grifo não muda nada", () => {
    expect(highlightEdit("a ==!x== b", 5, 6, 0)).toEqual({ text: "a x b", selStart: 2, selEnd: 3 });
    expect(highlightEdit("a b", 0, 3, 0)).toEqual({ text: "a b", selStart: 0, selEnd: 3 });
  });
  it("seleção em várias linhas grifa cada linha não vazia", () => {
    expect(highlightEdit("a\n\nb", 0, 4, 1).text).toBe("==a==\n\n==b==");
  });
  it("seleção só de espaços insere marcadores vazios no fim dela", () => {
    expect(highlightEdit("a  b", 1, 3, 1)).toEqual({ text: "a  ====b", selStart: 5, selEnd: 5 });
  });
});

describe("highlightEdit — revisão final", () => {
  it("seleção que pega parte de um grifo absorve o grifo inteiro (sem marcas soltas)", () => {
    expect(highlightEdit("xx ==a== yy", 0, 6, 2).text).toBe("==!xx a== yy");
    expect(highlightEdit("xx ==a== yy", 6, 11, 2).text).toBe("xx ==!a yy==");
    expect(highlightEdit("==a== ==b==", 5, 6, 2).text).toBe("==a== ==!b==");
  });
  it("marcadores de bloco ficam fora do grifo", () => {
    expect(highlightEdit("- a\n- b", 0, 7, 1).text).toBe("- ==a==\n- ==b==");
    expect(highlightEdit("# Título", 0, 8, 2).text).toBe("# ==!Título==");
    expect(highlightEdit("- [ ] tarefa", 0, 12, 1).text).toBe("- [ ] ==tarefa==");
    expect(highlightEdit("> 1. citado", 0, 11, 3).text).toBe("> 1. ==!!citado==");
  });
  it("linhas de bloco de código não são grifadas", () => {
    expect(highlightEdit("```\ncode\n```", 0, 12, 1).text).toBe("```\ncode\n```");
    const t = "a\n```\nb\n```\nc";
    expect(highlightEdit(t, 0, t.length, 1).text).toBe("==a==\n```\nb\n```\n==c==");
  });
  it("é linear ao grifar e remover em 66 000 linhas", () => {
    const t = "ab\n".repeat(66_000);
    const t0 = performance.now();
    const on = highlightEdit(t, 0, t.length, 1);
    highlightEdit(on.text, 0, on.text.length, 0);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe("stripHighlights — código e fórmula", () => {
  it("não mexe em == dentro de código inline, fórmula ou bloco de código", () => {
    expect(stripHighlights("`x==1 && y==2`")).toBe("`x==1 && y==2`");
    expect(stripHighlights("$a==b==c$")).toBe("$a==b==c$");
    expect(stripHighlights("```\n==a==\n```\n==b==")).toBe("```\n==a==\n```\nb");
  });
});
