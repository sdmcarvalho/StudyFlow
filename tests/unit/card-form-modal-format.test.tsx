import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/cards/actions", () => ({ createCard: vi.fn(), updateCard: vi.fn() }));
vi.mock("@/features/ai/actions", () => ({
  generateCardQuestion: vi.fn(),
  generateCardAnswer: vi.fn(),
  formatCardText: vi.fn(),
}));

import { formatCardText } from "@/features/ai/actions";
import { CardFormModal } from "@/features/cards/components/CardFormModal";

const onError = vi.fn();

function renderModal(props: Partial<React.ComponentProps<typeof CardFormModal>> = {}) {
  const utils = render(
    <CardFormModal
      open
      studyId="estudo-1"
      cellId="celula-1"
      descricaoEstudo="Biologia"
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onError={onError}
      {...props}
    />,
  );
  return { user: userEvent.setup(), ...utils };
}

const pergunta = () => screen.getByLabelText("Pergunta") as HTMLTextAreaElement;
const resposta = () => screen.getByLabelText("Resposta") as HTMLTextAreaElement;
const formatar = () => screen.getByRole("button", { name: /Formatar|Formatando/ });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(formatCardText).mockImplementation(async (text, campo) => ({ ok: true, text: `${campo}: ${text}` }));
});

describe("CardFormModal: layout", () => {
  it("Pergunta e Resposta ficam lado a lado no mesmo container de colunas", () => {
    renderModal();
    const columns = pergunta().closest("[data-columns]");
    expect(columns).not.toBeNull();
    expect(columns).toContainElement(resposta());
    expect(pergunta().rows).toBe(14);
  });
});

describe("CardFormModal: botão Formatar", () => {
  it("fica ao lado do IA e desabilitado com os dois campos vazios", () => {
    renderModal();
    expect(formatar()).toBeDisabled();
    expect(screen.getByRole("button", { name: "IA" }).nextElementSibling).toBe(formatar());
  });

  it("formata os dois campos com o campo de cada um", async () => {
    const { user } = renderModal({ initialPergunta: "p bagunçada" });
    await user.type(resposta(), "r bagunçada");
    await user.click(formatar());
    await waitFor(() => expect(pergunta().value).toBe("pergunta: p bagunçada"));
    expect(resposta().value).toBe("resposta: r bagunçada");
    expect(formatCardText).toHaveBeenCalledWith("p bagunçada", "pergunta");
    expect(formatCardText).toHaveBeenCalledWith("r bagunçada", "resposta");
    expect(onError).not.toHaveBeenCalled();
  });

  it("pula o campo vazio", async () => {
    const { user } = renderModal({ initialPergunta: "só a pergunta" });
    await user.click(formatar());
    await waitFor(() => expect(pergunta().value).toBe("pergunta: só a pergunta"));
    expect(formatCardText).toHaveBeenCalledTimes(1);
    expect(resposta().value).toBe("");
  });

  it("falha num campo mantém o texto dele e mostra o erro; o outro é aplicado", async () => {
    vi.mocked(formatCardText).mockImplementation(async (text, campo) =>
      campo === "resposta" ? { ok: false, message: "Falhou a resposta." } : { ok: true, text: "P ok" },
    );
    const { user } = renderModal({ initialPergunta: "p" });
    await user.type(resposta(), "r original");
    await user.click(formatar());
    await waitFor(() => expect(pergunta().value).toBe("P ok"));
    expect(resposta().value).toBe("r original");
    expect(onError).toHaveBeenCalledWith("Falhou a resposta.");
  });

  it("não aplica no campo que o usuário editou durante a chamada", async () => {
    const pending = deferred<{ ok: true; text: string }>();
    vi.mocked(formatCardText).mockReturnValue(pending.promise);
    const { user } = renderModal({ initialPergunta: "antes" });
    await user.click(formatar());
    await user.type(pergunta(), " e depois");
    pending.resolve({ ok: true, text: "formatado" });
    await waitFor(() => expect(formatar()).toHaveTextContent("Formatar"));
    expect(pergunta().value).toBe("antes e depois");
  });

  it("mostra 'Formatando…' e desabilita IA e Salvar enquanto roda", async () => {
    const pending = deferred<{ ok: true; text: string }>();
    vi.mocked(formatCardText).mockReturnValue(pending.promise);
    const { user } = renderModal({ initialPergunta: "p" });
    await user.click(formatar());
    expect(formatar()).toHaveTextContent("Formatando…");
    expect(formatar()).toBeDisabled();
    expect(screen.getByRole("button", { name: "IA" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    pending.resolve({ ok: true, text: "x" });
    await waitFor(() => expect(formatar()).toHaveTextContent("Formatar"));
  });

  it("erro inesperado mostra a mensagem genérica", async () => {
    vi.mocked(formatCardText).mockRejectedValue(new Error("rede"));
    const { user } = renderModal({ initialPergunta: "p" });
    await user.click(formatar());
    await waitFor(() => expect(onError).toHaveBeenCalledWith("Não foi possível usar a IA. Tente novamente."));
    expect(pergunta().value).toBe("p");
  });

  it("fechar o modal durante a chamada não aplica nada nem dá erro", async () => {
    const pending = deferred<{ ok: true; text: string }>();
    vi.mocked(formatCardText).mockReturnValue(pending.promise);
    const { user, unmount } = renderModal({ initialPergunta: "p" });
    await user.click(formatar());
    unmount();
    pending.resolve({ ok: true, text: "x" });
    await pending.promise;
    expect(onError).not.toHaveBeenCalled();
  });
});
