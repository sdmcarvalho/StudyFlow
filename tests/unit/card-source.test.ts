import { afterEach, describe, expect, it } from "vitest";
import { captureCardSource } from "@/features/estudo/editor/card-source";

afterEach(() => {
  document.body.innerHTML = "";
});

function focusedTextarea(value: string, start: number, end: number): void {
  document.body.innerHTML = '<div data-cell-id="c1"><textarea></textarea></div>';
  const textarea = document.querySelector("textarea")!;
  textarea.value = value;
  textarea.focus();
  textarea.setSelectionRange(start, end);
}

describe("captureCardSource — grifo", () => {
  it("a pergunta vinda do textarea sai sem as marcas do grifo", async () => {
    focusedTextarea("==!x== y", 0, 8);
    const source = await captureCardSource(null, "c1", "c1", [{ id: "c1", texto: "==!x== y" }] as never);
    expect(source).toEqual({ cellId: "c1", pergunta: "x y" });
  });
  it("== dentro de código fica como está", async () => {
    focusedTextarea("`x==1 && y==2`", 0, 14);
    const source = await captureCardSource(null, "c1", "c1", [{ id: "c1", texto: "`x==1 && y==2`" }] as never);
    expect(source.pergunta).toBe("`x==1 && y==2`");
  });
});
