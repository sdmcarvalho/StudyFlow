import { describe, expect, it } from "vitest";
import { firstLine, fullDayLabel, groupEventsByDay, previewLine, type CalendarEvent } from "@/features/calendario/events";

describe("firstLine", () => {
  it("devolve a primeira linha com texto", () => {
    expect(firstLine("2. Conhecer os diferentes tipos\n3. Outro item")).toBe("2. Conhecer os diferentes tipos");
    expect(firstLine("\n\n  Glossário  \nModelo")).toBe("Glossário");
  });

  it("texto vazio ou só com espaços devolve string vazia", () => {
    expect(firstLine("")).toBe("");
    expect(firstLine("   \n\t\n")).toBe("");
  });
});

describe("previewLine", () => {
  it("tira a marcação que atrapalharia a lista e mantém o texto", () => {
    expect(previewLine("## 1. Compreender os conceitos básicos")).toBe("1. Compreender os conceitos básicos");
    expect(previewLine("**Glossário**")).toBe("Glossário");
    expect(previewLine("Use `npm test` aqui")).toBe("Use npm test aqui");
    expect(previewLine("[Site do curso](https://exemplo.com) começa")).toBe("Site do curso começa");
    expect(previewLine("![foto](imagens/foto.png) legenda")).toBe("foto legenda");
  });

  it("não mexe no texto comum", () => {
    expect(previewLine("2. Conhecer os diferentes tipos de aprendizado;")).toBe(
      "2. Conhecer os diferentes tipos de aprendizado;",
    );
    expect(previewLine("_ênfase_ e 2 * 3")).toBe("_ênfase_ e 2 * 3");
    expect(previewLine("")).toBe("");
  });
});

describe("groupEventsByDay", () => {
  const base = {
    studyId: "s1",
    studyDescricao: "Física",
    cellNumber: 1,
    preview: "primeira",
  };
  const events: CalendarEvent[] = [
    { ...base, cellId: "a", date: "2026-11-22" },
    { ...base, cellId: "b", date: "2026-11-22" },
    { ...base, cellId: "c", date: "2026-11-03" },
  ];

  it("agrupa por dia, na ordem recebida, sem repetir o campo date", () => {
    const days = groupEventsByDay(events);
    expect(Object.keys(days)).toEqual(["2026-11-22", "2026-11-03"]);
    expect(days["2026-11-22"].map((event) => event.cellId)).toEqual(["a", "b"]);
    expect(days["2026-11-22"][0]).not.toHaveProperty("date");
    expect(days["2026-11-03"]).toHaveLength(1);
  });
});

describe("fullDayLabel", () => {
  it("escreve o dia por extenso", () => {
    expect(fullDayLabel("2026-11-22")).toBe("22 de Novembro de 2026");
    expect(fullDayLabel("2027-01-05")).toBe("5 de Janeiro de 2027");
  });
});