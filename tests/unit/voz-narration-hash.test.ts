import { describe, expect, it } from "vitest";
import { speechHash } from "@/features/voz/narration-hash";

describe("speechHash", () => {
  it("16 dígitos hexadecimais, estável", () => {
    expect(speechHash("Olá mundo")).toMatch(/^[0-9a-f]{16}$/);
    expect(speechHash("Olá mundo")).toBe(speechHash("Olá mundo"));
    expect(speechHash("")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("textos falados diferentes dão hashes diferentes", () => {
    expect(speechHash("Olá mundo")).not.toBe(speechHash("Olá mundo!"));
    expect(speechHash("ação")).not.toBe(speechHash("acao"));
  });

  it("só a formatação não muda o hash (a fala é a mesma)", () => {
    expect(speechHash("**Olá** mundo")).toBe(speechHash("Olá mundo"));
  });
});

describe("speechHash — grifo", () => {
  it("grifar não muda o hash (a narração não fica desatualizada)", () => {
    expect(speechHash("Uma ==!!ideia central== aqui")).toBe(speechHash("Uma ideia central aqui"));
  });
});
