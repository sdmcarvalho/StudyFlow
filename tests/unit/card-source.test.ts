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
});
