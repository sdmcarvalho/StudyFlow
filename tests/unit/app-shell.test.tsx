import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/estudo" }));
vi.mock("@/features/auth/actions", () => ({ logoutAction: vi.fn() }));

import { AppShell } from "@/components/layout/AppShell";

function setup(role: "SUPER" | "USER" = "USER") {
  render(
    <AppShell user={{ name: "Ana Souza", email: "ana@x.com", role }}>
      <p>Conteúdo</p>
    </AppShell>,
  );
  return {
    toggle: () => screen.getByRole("button", { name: /menu/i }),
  };
}

afterEach(() => {
  document.body.style.overflow = "";
});

describe("AppShell", () => {
  it("renderiza o conteúdo e os cinco itens do menu", () => {
    setup();
    expect(screen.getByText("Conteúdo")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Navegação principal" });
    expect(nav).toHaveTextContent("Estudo");
    expect(nav).toHaveTextContent("Testes");
    expect(nav).toHaveTextContent("Calendário");
    expect(nav).toHaveTextContent("Agenda");
    expect(nav).toHaveTextContent("Configuração");
  });

  it("mostra o nome do usuário (e-mail no title) e o botão Sair na barra superior", () => {
    setup();
    expect(screen.getByText("Ana Souza")).toHaveAttribute("title", "ana@x.com");
    expect(screen.getByRole("button", { name: "Sair" })).toBeInTheDocument();
  });

  it("Configuração vem depois de Agenda e aponta para /configuracao", () => {
    setup();
    const links = within(screen.getByRole("navigation", { name: "Navegação principal" })).getAllByRole("link");
    const labels = links.map((link) => link.textContent ?? "");
    const agenda = labels.findIndex((text) => text.includes("Agenda"));
    const config = labels.findIndex((text) => text.includes("Configuração"));
    expect(config).toBe(agenda + 1);
    expect(links[config]).toHaveAttribute("href", "/configuracao");
    expect(links[config]).not.toHaveAttribute("aria-current");
  });

  it("o item Usuários só aparece para o superusuário", () => {
    setup("SUPER");
    expect(screen.getByRole("link", { name: /Usuários/ })).toHaveAttribute("href", "/usuarios");
  });

  it("usuário comum não vê o item Usuários", () => {
    setup("USER");
    expect(screen.queryByRole("link", { name: /Usuários/ })).not.toBeInTheDocument();
  });

  it("marca só o item da rota atual com aria-current", () => {
    setup();
    expect(screen.getByRole("link", { name: /Estudo/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Testes/ })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: /Agenda/ })).not.toHaveAttribute("aria-current");
  });

  it("os links apontam para /estudo, /testes, /calendario e /agenda", () => {
    setup();
    expect(screen.getByRole("link", { name: /Estudo/ })).toHaveAttribute("href", "/estudo");
    expect(screen.getByRole("link", { name: /Testes/ })).toHaveAttribute("href", "/testes");
    expect(screen.getByRole("link", { name: /Calendário/ })).toHaveAttribute("href", "/calendario");
    expect(screen.getByRole("link", { name: /Agenda/ })).toHaveAttribute("href", "/agenda");
  });

  it("o botão alterna 'Abrir menu'/'Fechar menu', aria-expanded e o scroll do body", async () => {
    const { toggle } = setup();
    expect(toggle()).toHaveAttribute("aria-label", "Abrir menu");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-label", "Fechar menu");
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(document.body.style.overflow).toBe("hidden");

    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(document.body.style.overflow).toBe("");
  });

  it("Escape fecha o drawer", async () => {
    const { toggle } = setup();
    await userEvent.click(toggle());
    await userEvent.keyboard("{Escape}");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("clicar no overlay fecha o drawer", async () => {
    const { toggle } = setup();
    await userEvent.click(toggle());
    await userEvent.click(screen.getByTestId("sidebar-overlay"));
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("clicar num item do menu fecha o drawer", async () => {
    const { toggle } = setup();
    await userEvent.click(toggle());
    // jsdom não implementa navegação: cancela o clique no link depois dos handlers do React.
    const cancel = (event: Event) => event.preventDefault();
    document.addEventListener("click", cancel);
    await userEvent.click(screen.getByRole("link", { name: /Testes/ }));
    document.removeEventListener("click", cancel);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("redimensionar para 768px ou mais fecha o drawer", async () => {
    const { toggle } = setup();
    await userEvent.click(toggle());
    act(() => {
      window.innerWidth = 1024;
      window.dispatchEvent(new Event("resize"));
    });
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });
});
