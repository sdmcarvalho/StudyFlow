import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadBackup } from "@/features/estudo/backup-client";

const fetchMock = vi.fn();
let clicked: { href: string; download: string }[];

beforeEach(() => {
  clicked = [];
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:fake");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.href, download: this.download });
  });
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("downloadBackup", () => {
  it("baixa o zip com o nome do servidor", async () => {
    fetchMock.mockResolvedValue(
      new Response(new Blob(["zip"]), {
        status: 200,
        headers: { "Content-Disposition": "attachment; filename*=UTF-8''F%C3%ADsica%20-%20backup%202026-11-23.zip" },
      }),
    );
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      expect(await downloadBackup("abc 1")).toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledWith("/estudo/abc%201/backup", { cache: "no-store" });
      expect(clicked).toEqual([{ href: "blob:fake", download: "Física - backup 2026-11-23.zip" }]);
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sem nome no cabeçalho: backup.zip", async () => {
    fetchMock.mockResolvedValue(new Response(new Blob(["zip"]), { status: 200 }));
    await downloadBackup("x");
    expect(clicked[0].download).toBe("backup.zip");
  });

  it("erro do servidor: devolve a mensagem dele e não baixa nada", async () => {
    fetchMock.mockResolvedValue(Response.json({ message: "A pasta deste Estudo ainda não tem arquivos." }, { status: 404 }));
    expect(await downloadBackup("x")).toEqual({ ok: false, message: "A pasta deste Estudo ainda não tem arquivos." });
    expect(clicked).toEqual([]);
  });

  it("erro sem corpo JSON: mensagem padrão", async () => {
    fetchMock.mockResolvedValue(new Response("oops", { status: 500 }));
    expect(await downloadBackup("x")).toEqual({ ok: false, message: "Não foi possível fazer o backup." });
  });

  it("rede caída: mensagem de rede", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await downloadBackup("x")).toEqual({
      ok: false,
      message: "Não foi possível falar com o servidor. Tente de novo.",
    });
  });
});
