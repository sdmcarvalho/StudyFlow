import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { StudyFormModal } from "@/features/estudo/components/StudyFormModal";
import { downloadBackup } from "@/features/estudo/backup-client";

vi.mock("@/features/estudo/actions", () => ({ createStudyRecord: vi.fn(), updateStudyRecord: vi.fn() }));
vi.mock("@/features/estudo/backup-client", () => ({ downloadBackup: vi.fn() }));

const RECORD = {
  id: "r1",
  descricao: "Física II",
  pasta: "C:\\StudyFlow\\Ana\\Fisica",
  dataInicial: "2026-11-01",
  dataAtualizacao: "2026-11-02",
};

function renderEdit() {
  render(<StudyFormModal open record={RECORD} baseDir="C:\\StudyFlow" onClose={vi.fn()} onSaved={vi.fn()} onError={vi.fn()} />);
  return userEvent.setup();
}

function renderNew(baseDir: string) {
  render(<StudyFormModal open record={null} baseDir={baseDir} onClose={vi.fn()} onSaved={vi.fn()} onError={vi.fn()} />);
  return screen.getByLabelText("Pasta") as HTMLInputElement;
}

describe("StudyFormModal: pasta inicial de um novo Estudo", () => {
  it("base POSIX recebe '/' no fim", () => {
    expect(renderNew("/var/sf/ana").value).toBe("/var/sf/ana/");
  });

  it("base Windows recebe a barra invertida no fim", () => {
    expect(renderNew("C:\\Estudos").value).toBe("C:\\Estudos\\");
  });

  it("raiz de unidade não ganha barra duplicada", () => {
    expect(renderNew("D:\\").value).toBe("D:\\");
  });
});

describe("StudyFormModal: Backup", () => {
  it("aparece só em Editar registro", () => {
    renderNew("C:\\Estudos");
    expect(screen.queryByRole("button", { name: "Backup" })).not.toBeInTheDocument();
  });

  it("baixa o backup do registro e fica em Preparando… até terminar (um clique só)", async () => {
    let finish: (value: { ok: true }) => void = () => {};
    vi.mocked(downloadBackup).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = renderEdit();
    await user.click(screen.getByRole("button", { name: "Backup" }));
    const busy = screen.getByRole("button", { name: "Preparando…" });
    expect(busy).toBeDisabled();
    await user.click(busy);
    expect(downloadBackup).toHaveBeenCalledTimes(1);
    expect(downloadBackup).toHaveBeenCalledWith("r1");
    finish({ ok: true });
    expect(await screen.findByRole("button", { name: "Backup" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("erro aparece no modal", async () => {
    vi.mocked(downloadBackup).mockResolvedValue({ ok: false, message: "A pasta deste Estudo ainda não tem arquivos." });
    const user = renderEdit();
    await user.click(screen.getByRole("button", { name: "Backup" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A pasta deste Estudo ainda não tem arquivos.");
  });
});
