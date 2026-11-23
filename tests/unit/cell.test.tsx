import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Cell } from "@/features/estudo/editor/components/Cell";
import { uploadImage } from "@/features/estudo/editor/upload";
import { formatDateTimeBR } from "@/lib/dates";

vi.mock("@/features/estudo/editor/upload", () => ({ uploadImage: vi.fn() }));

const uploadMock = vi.mocked(uploadImage);

type Props = ComponentProps<typeof Cell>;

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    cell: { id: "c1", texto: "**forte**" },
    index: 0,
    total: 3,
    mode: "default",
    editing: false,
    studyId: "S1",
    onEdit: vi.fn(),
    onStopEditing: vi.fn(),
    onChange: vi.fn(),
    onAddBelow: vi.fn(),
    onDelete: vi.fn(),
    registerTextarea: vi.fn(),
    ...overrides,
  };
}

/** A área focável da célula renderizada: a que é descrita pela dica de edição. */
function getView(groupName: string): HTMLElement {
  const group = screen.getByRole("group", { name: groupName });
  const view = group.querySelector<HTMLElement>("[aria-describedby]");
  if (!view) throw new Error("área focável não encontrada");
  return view;
}

function setup(overrides: Partial<Props> = {}) {
  const props = makeProps(overrides);
  const utils = render(<Cell {...props} />);
  return { ...utils, props };
}

describe("Cell — modo padrão", () => {
  it("mostra o Markdown renderizado sem textarea", () => {
    const { container } = setup();
    expect(container.querySelector("strong")).toHaveTextContent("forte");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("célula vazia mostra o aviso", () => {
    setup({ cell: { id: "c1", texto: "" } });
    expect(screen.getByText("Célula vazia. Clique para editar.")).toBeInTheDocument();
  });

  it("clicar e Enter com a célula focada chamam onEdit(id)", async () => {
    const { props } = setup();
    const view = getView("Célula 1 de 3");
    await userEvent.click(view);
    expect(props.onEdit).toHaveBeenCalledWith("c1");

    view.focus();
    await userEvent.keyboard("{Enter}");
    expect(props.onEdit).toHaveBeenCalledTimes(2);
  });

  it("em edição mostra a textarea com o texto e o resultado ao vivo; Esc para a edição", async () => {
    const { props, container } = setup({ editing: true });
    const textarea = screen.getByRole("textbox");
    expect(textarea).toHaveValue("**forte**");
    expect(container.querySelector("strong")).toHaveTextContent("forte");
    // Entra em edição com o foco no texto e o cursor no fim.
    expect(textarea).toHaveFocus();
    expect((textarea as HTMLTextAreaElement).selectionStart).toBe(9);

    await userEvent.keyboard("{Escape}");
    expect(props.onStopEditing).toHaveBeenCalledTimes(1);
  });

  it("digitar chama onChange(id, texto)", async () => {
    const onChange = vi.fn();
    function Harness() {
      const [texto, setTexto] = useState("");
      return (
        <Cell
          {...makeProps({ editing: true, cell: { id: "c1", texto } })}
          onChange={(id, value) => {
            onChange(id, value);
            setTexto(value);
          }}
        />
      );
    }
    render(<Harness />);
    await userEvent.type(screen.getByRole("textbox"), "oi");
    expect(onChange).toHaveBeenLastCalledWith("c1", "oi");
  });

  it("perder o foco para fora da célula para a edição; para dentro, não", async () => {
    const props = makeProps({ editing: true });
    render(
      <>
        <Cell {...props} />
        <button type="button">fora</button>
      </>,
    );
    const textarea = screen.getByRole("textbox");
    fireEvent.blur(textarea, { relatedTarget: screen.getByRole("button", { name: "Excluir célula" }) });
    expect(props.onStopEditing).not.toHaveBeenCalled();

    fireEvent.blur(textarea, { relatedTarget: screen.getByRole("button", { name: "fora" }) });
    expect(props.onStopEditing).toHaveBeenCalledTimes(1);
  });

  it("registra a textarea e a desregistra ao sair da edição", () => {
    const props = makeProps({ editing: true });
    const { rerender } = render(<Cell {...props} />);
    expect(props.registerTextarea).toHaveBeenLastCalledWith("c1", screen.getByRole("textbox"));

    rerender(<Cell {...props} editing={false} />);
    expect(props.registerTextarea).toHaveBeenLastCalledWith("c1", null);
  });

  it("Adicionar célula abaixo e Excluir célula chamam as callbacks com o id", async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Adicionar célula abaixo" }));
    expect(props.onAddBelow).toHaveBeenCalledWith("c1");
    await userEvent.click(screen.getByRole("button", { name: "Excluir célula" }));
    expect(props.onDelete).toHaveBeenCalledWith("c1");
    expect(props.onEdit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Arrastar célula" })).toBeInTheDocument();
  });

  it("a célula renderizada expõe o conteúdo e não é um botão", () => {
    setup({ cell: { id: "c1", texto: "# Título\n\n- item\n\n[site](https://exemplo.com)" } });
    const group = screen.getByRole("group", { name: "Célula 1 de 3" });
    expect(within(group).getByRole("heading", { name: "Título" })).toBeInTheDocument();
    expect(within(group).getByRole("listitem")).toHaveTextContent("item");
    expect(within(group).getByRole("link", { name: "site" })).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: /editar/i })).not.toBeInTheDocument();
  });

  it("a área focável tem a dica de edição como descrição", () => {
    setup();
    const view = getView("Célula 1 de 3");
    expect(view).toHaveAttribute("tabindex", "0");
    expect(view).not.toHaveAttribute("role");
    expect(view).not.toHaveAttribute("aria-label");
    expect(view).toHaveAccessibleDescription("Pressione Enter para editar");
  });

  it("Enter num link interno e clique no link não abrem a edição", async () => {
    const { props } = setup({ cell: { id: "c1", texto: "[site](https://exemplo.com)" } });
    const link = screen.getByRole("link", { name: "site" });
    link.addEventListener("click", (event) => event.preventDefault());
    await userEvent.click(link);
    link.focus();
    await userEvent.keyboard("{Enter}");
    expect(props.onEdit).not.toHaveBeenCalled();
  });

  it("tem role group com nome Célula N de M", () => {
    setup({ index: 1, total: 4 });
    expect(screen.getByRole("group", { name: "Célula 2 de 4" })).toBeInTheDocument();
  });

  it("mostra o número da célula (posição + 1) abaixo da lixeira, sem ser botão", () => {
    setup({ index: 1, total: 4 });
    const group = screen.getByRole("group", { name: "Célula 2 de 4" });
    const number = within(group).getByText("2");
    const trash = within(group).getByRole("button", { name: "Excluir célula" });

    expect(number.compareDocumentPosition(trash) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(number.parentElement).toBe(trash.parentElement);
    expect(number.closest("button")).toBeNull();
    expect(number).not.toHaveAttribute("tabindex");
    expect(number).toHaveAttribute("aria-hidden", "true");
  });

  it("o número acompanha a posição quando a célula muda de lugar", () => {
    const { rerender, props } = setup({ index: 0, total: 3 });
    expect(screen.getByText("1")).toBeInTheDocument();
    rerender(<Cell {...props} index={2} />);
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByText("1")).not.toBeInTheDocument();
  });
});

describe("Cell — modos dividida e preview", () => {
  it("split mostra textarea e resultado mesmo sem edição", () => {
    const { container } = setup({ mode: "split" });
    expect(screen.getByRole("textbox")).toHaveValue("**forte**");
    expect(container.querySelector("strong")).toHaveTextContent("forte");
  });

  it("preview mostra só o resultado, sem textarea, alça, lixeira nem +", async () => {
    const { container, props } = setup({ mode: "preview" });
    const group = screen.getByRole("group", { name: "Célula 1 de 3" });
    expect(container.querySelector("strong")).toHaveTextContent("forte");
    expect(within(group).queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Arrastar célula" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Excluir célula" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Adicionar célula abaixo" })).not.toBeInTheDocument();
    expect(within(group).queryByText("1")).not.toBeInTheDocument();
    expect(group.querySelector("[aria-describedby]")).toBeNull();
    expect(group.querySelector("[tabindex='0']")).toBeNull();
    await userEvent.click(container.querySelector("strong")!);
    expect(props.onEdit).not.toHaveBeenCalled();
  });
});

describe("Cell — foco da textarea", () => {
  it("no modo dividido, focar a textarea chama onFocusCell(id)", async () => {
    const onFocusCell = vi.fn();
    setup({ mode: "split", onFocusCell });
    await userEvent.click(screen.getByRole("textbox"));
    expect(onFocusCell).toHaveBeenCalledWith("c1");
  });

  it("no modo padrão em edição, focar a textarea chama onFocusCell(id)", () => {
    const onFocusCell = vi.fn();
    setup({ editing: true, onFocusCell });
    // O efeito de entrada em edição já foca a textarea.
    expect(onFocusCell).toHaveBeenCalledWith("c1");
  });

  it("entrar em edição com a textarea já focada não leva o cursor para o fim", () => {
    const props = makeProps({ mode: "split", cell: { id: "c1", texto: "abcdef" } });
    const { rerender } = render(<Cell {...props} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(2, 2);

    rerender(<Cell {...props} editing />);
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe(2);
    expect(textarea.selectionEnd).toBe(2);
  });
});

describe("Cell — colar e soltar imagem", () => {
  const ok = { ok: true as const, path: "imagens/foto-20261025-101530.png", alt: "foto" };

  function png(name = "foto.png"): File {
    return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: "image/png" });
  }

  function editor(texto: string, caret: number, overrides: Partial<Props> = {}) {
    const props = makeProps({ mode: "split", cell: { id: "c1", texto }, ...overrides });
    render(<Cell {...props} />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(caret, caret);
    return { props, textarea };
  }

  beforeEach(() => {
    uploadMock.mockReset();
  });

  it("colar um arquivo de imagem envia e insere o Markdown na posição do cursor", async () => {
    uploadMock.mockResolvedValue(ok);
    const { props, textarea } = editor("abcd", 2);
    const file = png();
    const notCanceled = fireEvent.paste(textarea, { clipboardData: { files: [file], types: ["Files"] } });

    expect(notCanceled).toBe(false);
    expect(uploadMock).toHaveBeenCalledWith("S1", file);
    const md = "![foto](imagens/foto-20261025-101530.png)";
    await waitFor(() => expect(props.onChange).toHaveBeenCalledWith("c1", `ab${md}cd`));
    expect(textarea.selectionStart).toBe(2 + md.length);
    expect(textarea.selectionEnd).toBe(2 + md.length);
  });

  it("colar troca o trecho selecionado pela imagem", async () => {
    uploadMock.mockResolvedValue(ok);
    const { props, textarea } = editor("abcd", 0);
    textarea.setSelectionRange(1, 3);
    fireEvent.paste(textarea, { clipboardData: { files: [png()], types: ["Files"] } });
    await waitFor(() =>
      expect(props.onChange).toHaveBeenCalledWith("c1", "a![foto](imagens/foto-20261025-101530.png)d"),
    );
  });

  it("colar texto ou arquivo que não é imagem segue o padrão do navegador", () => {
    const { textarea } = editor("abcd", 2);
    expect(fireEvent.paste(textarea, { clipboardData: { files: [], types: ["text/plain"] } })).toBe(true);
    const pdf = new File(["%PDF"], "a.pdf", { type: "application/pdf" });
    expect(fireEvent.paste(textarea, { clipboardData: { files: [pdf], types: ["Files"] } })).toBe(true);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("soltar um arquivo de imagem envia e insere", async () => {
    uploadMock.mockResolvedValue(ok);
    const { props, textarea } = editor("abcd", 4);
    const file = png();
    expect(fireEvent.dragOver(textarea, { dataTransfer: { files: [file], types: ["Files"] } })).toBe(false);
    expect(fireEvent.drop(textarea, { dataTransfer: { files: [file], types: ["Files"] } })).toBe(false);
    expect(uploadMock).toHaveBeenCalledWith("S1", file);
    await waitFor(() =>
      expect(props.onChange).toHaveBeenCalledWith("c1", "abcd![foto](imagens/foto-20261025-101530.png)"),
    );
  });

  it("arrastar texto para a textarea segue o padrão do navegador", () => {
    const { textarea } = editor("abcd", 4);
    expect(fireEvent.dragOver(textarea, { dataTransfer: { files: [], types: ["text/plain"] } })).toBe(true);
    expect(fireEvent.drop(textarea, { dataTransfer: { files: [], types: ["text/plain"] } })).toBe(true);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("soltar arquivo que não é imagem não envia nem deixa o navegador abrir o arquivo", () => {
    const { textarea } = editor("abcd", 4);
    const pdf = new File(["%PDF"], "a.pdf", { type: "application/pdf" });
    expect(fireEvent.drop(textarea, { dataTransfer: { files: [pdf], types: ["Files"] } })).toBe(false);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("se a edição terminar durante o envio, a imagem entra no fim da célula", async () => {
    let resolve!: (value: typeof ok) => void;
    uploadMock.mockReturnValue(new Promise((r) => (resolve = r)));
    const props = makeProps({ editing: true, cell: { id: "c1", texto: "abcd" } });
    const { rerender } = render(<Cell {...props} />);
    fireEvent.paste(screen.getByRole("textbox"), { clipboardData: { files: [png()], types: ["Files"] } });
    rerender(<Cell {...props} editing={false} />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    resolve(ok);
    await waitFor(() =>
      expect(props.onChange).toHaveBeenCalledWith("c1", "abcd\n\n![foto](imagens/foto-20261025-101530.png)"),
    );
  });

  it("falha no envio chama onImageError com a mensagem e não insere", async () => {
    uploadMock.mockResolvedValue({ ok: false, message: "Não foi possível salvar a imagem." });
    const onImageError = vi.fn();
    const { props, textarea } = editor("abcd", 2, { onImageError });
    fireEvent.paste(textarea, { clipboardData: { files: [png()], types: ["Files"] } });
    await waitFor(() => expect(onImageError).toHaveBeenCalledWith("Não foi possível salvar a imagem."));
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("o alt vindo do servidor não quebra o Markdown", async () => {
    uploadMock.mockResolvedValue({ ok: true, path: "imagens/x.png", alt: "a]b|c\nd" });
    const { props, textarea } = editor("", 0);
    fireEvent.paste(textarea, { clipboardData: { files: [png()], types: ["Files"] } });
    await waitFor(() => expect(props.onChange).toHaveBeenCalledWith("c1", "![a b c d](imagens/x.png)"));
  });
});

describe("Cell — datas da célula", () => {
  const criadaEm = "2026-11-20T15:00:00.000Z";
  const alteradaEm = "2026-11-21T18:30:00.000Z";

  it("mostra a criação e a alteração no canto do card", () => {
    setup({ cell: { id: "c1", texto: "x", criadaEm, alteradaEm } });
    expect(screen.getByText(`Criada em ${formatDateTimeBR(criadaEm)}`)).toBeInTheDocument();
    expect(screen.getByText(`Alterada em ${formatDateTimeBR(alteradaEm)}`)).toBeInTheDocument();
  });

  it("mostra só a alteração quando a criação não é conhecida", () => {
    setup({ cell: { id: "c1", texto: "x", alteradaEm } });
    expect(screen.queryByText(/Criada em/)).not.toBeInTheDocument();
    expect(screen.getByText(`Alterada em ${formatDateTimeBR(alteradaEm)}`)).toBeInTheDocument();
  });

  it("sem datas (documento antigo não migrado) não mostra a linha", () => {
    setup();
    expect(screen.queryByText(/Criada em|Alterada em/)).not.toBeInTheDocument();
  });

  it("as datas aparecem também na célula em edição", () => {
    setup({ editing: true, cell: { id: "c1", texto: "x", criadaEm, alteradaEm } });
    expect(screen.getByText(`Criada em ${formatDateTimeBR(criadaEm)}`)).toBeInTheDocument();
  });
});

describe("Cell — link vindo do calendário", () => {
  function stubScroll() {
    const scrollIntoView = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });
    return {
      scrollIntoView,
      restore: () => {
        if (original) {
          Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: original });
        } else {
          delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollIntoView;
        }
      },
    };
  }

  it("rola até a célula e a foca ao abrir", () => {
    const { scrollIntoView, restore } = stubScroll();
    try {
      setup({ focusOnMount: true });
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
      const group = screen.getByRole("group", { name: "Célula 1 de 3" });
      expect(group.contains(document.activeElement)).toBe(true);
    } finally {
      restore();
    }
  });

  it("no modo dividido, o foco vai para a textarea", () => {
    const { restore } = stubScroll();
    try {
      setup({ focusOnMount: true, mode: "split" });
      expect(document.activeElement).toBe(screen.getByRole("textbox"));
    } finally {
      restore();
    }
  });

  it("sem focusOnMount não rola nem rouba o foco", () => {
    const { scrollIntoView, restore } = stubScroll();
    try {
      setup();
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.body);
    } finally {
      restore();
    }
  });
});

describe("Cell — narração (ouvir e baixar)", () => {
  class FakeAudio {
    static instances: FakeAudio[] = [];
    static playResult: () => Promise<void> = () => Promise.resolve();
    listeners: Record<string, (() => void)[]> = {};
    addEventListener = (name: string, fn: () => void) => {
      (this.listeners[name] ??= []).push(fn);
    };
    emit(name: string) {
      for (const fn of this.listeners[name] ?? []) fn();
    }
    paused = true;
    play = vi.fn(() => {
      const result = FakeAudio.playResult();
      return result.then(() => {
        this.paused = false;
        this.emit("play");
      });
    });
    pause = vi.fn(() => {
      this.paused = true;
      this.emit("pause");
    });
    constructor(public src: string) {
      FakeAudio.instances.push(this);
    }
  }
  const AUDIO = {
    url: "/estudo/S1/audios/c1?v=2026-11-23T10%3A00%3A00.000Z",
    downloadUrl: "/estudo/S1/audios/c1?baixar=1&v=2026-11-23T10%3A00%3A00.000Z",
    fileName: "Estudo - célula 1.mp3",
    stale: false,
  };
  const criadaEm = "2026-11-20T12:00:00.000Z";

  beforeEach(() => {
    FakeAudio.instances = [];
    FakeAudio.playResult = () => Promise.resolve();
    vi.stubGlobal("Audio", FakeAudio);
    return () => vi.unstubAllGlobals();
  });

  it("sem áudio, não há ouvir nem baixar", () => {
    setup({ cell: { id: "c1", texto: "Oi", criadaEm } });
    expect(screen.queryByRole("button", { name: "Ouvir narração" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Baixar MP3" })).toBeNull();
  });

  it("com áudio: ouvir, baixar e o | antes de Criada em", () => {
    setup({ cell: { id: "c1", texto: "Oi", criadaEm }, audio: AUDIO });
    const play = screen.getByRole("button", { name: "Ouvir narração" });
    const download = screen.getByRole("link", { name: "Baixar MP3" });
    expect(download).toHaveAttribute("href", AUDIO.downloadUrl);
    expect(download).toHaveAttribute("download", AUDIO.fileName);
    const separator = screen.getByText("|");
    const created = screen.getByText(`Criada em ${formatDateTimeBR(criadaEm)}`);
    expect(play.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(download.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(separator.compareDocumentPosition(created) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("com áudio e sem datas, a linha aparece mesmo assim", () => {
    setup({ cell: { id: "c1", texto: "Oi" }, audio: AUDIO });
    expect(screen.getByRole("button", { name: "Ouvir narração" })).toBeInTheDocument();
  });

  it("ouvir toca a URL como está e vira Pausar; pausar para", async () => {
    setup({ cell: { id: "c1", texto: "Oi" }, audio: AUDIO });
    await userEvent.click(screen.getByRole("button", { name: "Ouvir narração" }));
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0].src).toBe(AUDIO.url);
    expect(FakeAudio.instances[0].play).toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Pausar narração" }));
    expect(FakeAudio.instances[0].pause).toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Ouvir narração" })).toBeInTheDocument();
  });

  it("tocar outra célula pausa esta", async () => {
    render(
      <>
        <Cell {...makeProps({ cell: { id: "c1", texto: "Um" }, audio: AUDIO })} />
        <Cell {...makeProps({ cell: { id: "c2", texto: "Dois" }, index: 1, audio: { ...AUDIO, url: "/b" } })} />
      </>,
    );
    const [first, second] = screen.getAllByRole("button", { name: "Ouvir narração" });
    await userEvent.click(first);
    await userEvent.click(second);
    expect(FakeAudio.instances[0].pause).toHaveBeenCalled();
    expect(FakeAudio.instances[1].play).toHaveBeenCalled();
  });

  it("pausa vinda de fora (tecla de mídia) e o fim do áudio voltam o ícone para Ouvir", async () => {
    setup({ cell: { id: "c1", texto: "Oi" }, audio: AUDIO });
    await userEvent.click(screen.getByRole("button", { name: "Ouvir narração" }));
    await screen.findByRole("button", { name: "Pausar narração" });
    act(() => FakeAudio.instances[0].emit("pause"));
    expect(screen.getByRole("button", { name: "Ouvir narração" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ouvir narração" }));
    await screen.findByRole("button", { name: "Pausar narração" });
    act(() => FakeAudio.instances[0].emit("ended"));
    expect(screen.getByRole("button", { name: "Ouvir narração" })).toBeInTheDocument();
  });

  it("tocar falha (arquivo sumiu): avisa e o ícone fica em Ouvir", async () => {
    FakeAudio.playResult = () => Promise.reject(new Error("404"));
    const onAudioError = vi.fn();
    setup({ cell: { id: "c1", texto: "Oi" }, audio: AUDIO, onAudioError });
    await userEvent.click(screen.getByRole("button", { name: "Ouvir narração" }));
    await waitFor(() => expect(onAudioError).toHaveBeenCalledWith("Não foi possível tocar a narração. Narre de novo."));
    expect(screen.getByRole("button", { name: "Ouvir narração" })).toBeInTheDocument();
  });

  it("erro durante a reprodução também avisa", async () => {
    const onAudioError = vi.fn();
    setup({ cell: { id: "c1", texto: "Oi" }, audio: AUDIO, onAudioError });
    await userEvent.click(screen.getByRole("button", { name: "Ouvir narração" }));
    await screen.findByRole("button", { name: "Pausar narração" });
    act(() => FakeAudio.instances[0].emit("error"));
    expect(onAudioError).toHaveBeenCalledWith("Não foi possível tocar a narração. Narre de novo.");
    expect(screen.getByRole("button", { name: "Ouvir narração" })).toBeInTheDocument();
  });

  it("desatualizado: os dois ganham a dica", () => {
    setup({ cell: { id: "c1", texto: "Oi" }, audio: { ...AUDIO, stale: true } });
    const hint = "O texto mudou depois da narração. Narre de novo para atualizar.";
    expect(screen.getByRole("button", { name: "Ouvir narração" })).toHaveAttribute("title", hint);
    expect(screen.getByRole("link", { name: "Baixar MP3" })).toHaveAttribute("title", hint);
    expect(screen.getByRole("button", { name: "Ouvir narração" })).toHaveAttribute("data-stale");
  });
});
