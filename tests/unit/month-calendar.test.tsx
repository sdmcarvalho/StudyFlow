import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/calendario/actions", () => ({ loadMonthEvents: vi.fn() }));

import { loadMonthEvents } from "@/features/calendario/actions";
import { MonthCalendar } from "@/features/calendario/components/MonthCalendar";
import calendarStyles from "@/features/calendario/components/MonthCalendar.module.css";
import type { CalendarEvent } from "@/features/calendario/events";

const loadMock = vi.mocked(loadMonthEvents);

const EVENT: CalendarEvent = {
  date: "2026-11-22",
  studyId: "s1",
  studyDescricao: "Aprendizado de Máquinas - COM410 - Turma 001",
  cellId: "c1",
  cellNumber: 4,
  preview: "2. Conhecer os diferentes tipos de aprendizado;",
};

beforeEach(() => {
  loadMock.mockReset();
  loadMock.mockResolvedValue([]);
});

function renderCalendar(today = "2026-11-22", events: CalendarEvent[] = []) {
  return render(<MonthCalendar today={today} initialEvents={events} />);
}

function heading() {
  return screen.getByRole("heading", { level: 2 });
}

describe("MonthCalendar — grade do mês", () => {
  it("mostra o mês de hoje, os dias da semana e o dia de hoje destacado", () => {
    renderCalendar();
    expect(heading()).toHaveTextContent("Novembro de 2026");

    const table = screen.getByRole("table", { name: "Novembro de 2026" });
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]);

    const today = within(table).getByText("22");
    expect(today).toHaveAttribute("datetime", "2026-11-22");
    expect(today).toHaveAttribute("aria-current", "date");
    expect(within(table).getByText("1", { selector: "time[datetime='2026-11-01']" })).toBeInTheDocument();
  });

  it("mostra os dias do mês anterior e do seguinte para completar as semanas", () => {
    renderCalendar();
    const table = screen.getByRole("table", { name: "Novembro de 2026" });
    // 1º de novembro de 2026 cai num domingo: a última semana é completada com os primeiros dias de dezembro.
    expect(within(table).queryByText("1", { selector: "time[datetime='2026-10-26']" })).not.toBeInTheDocument();
    expect(within(table).getByText("30")).toHaveAttribute("datetime", "2026-11-30");
    expect(within(table).getByText("1", { selector: "time[datetime='2026-12-01']" })).toBeInTheDocument();
  });

  it("marca o dia de hoje uma única vez", () => {
    renderCalendar();
    const table = screen.getByRole("table", { name: "Novembro de 2026" });
    expect(table.querySelectorAll("[aria-current='date']")).toHaveLength(1);
  });
});

describe("MonthCalendar — troca de mês e ano", () => {
  it("os botões de baixo andam um mês para a frente e para trás", async () => {
    renderCalendar();
    await userEvent.click(screen.getByRole("button", { name: "Mês seguinte" }));
    expect(heading()).toHaveTextContent("Dezembro de 2026");

    await userEvent.click(screen.getByRole("button", { name: "Mês anterior" }));
    await userEvent.click(screen.getByRole("button", { name: "Mês anterior" }));
    expect(heading()).toHaveTextContent("Outubro de 2026");
  });

  it("passar de dezembro para janeiro muda o ano", async () => {
    renderCalendar("2026-12-15");
    expect(heading()).toHaveTextContent("Dezembro de 2026");
    await userEvent.click(screen.getByRole("button", { name: "Mês seguinte" }));
    expect(heading()).toHaveTextContent("Janeiro de 2027");
  });

  it("voltar de janeiro para dezembro muda o ano", async () => {
    renderCalendar("2026-01-10");
    await userEvent.click(screen.getByRole("button", { name: "Mês anterior" }));
    expect(heading()).toHaveTextContent("Dezembro de 2025");
  });

  it("os botões de ano mudam só o ano, mantendo o mês", async () => {
    renderCalendar();
    await userEvent.click(screen.getByRole("button", { name: "Ano seguinte" }));
    expect(heading()).toHaveTextContent("Novembro de 2027");

    await userEvent.click(screen.getByRole("button", { name: "Ano anterior" }));
    await userEvent.click(screen.getByRole("button", { name: "Ano anterior" }));
    expect(heading()).toHaveTextContent("Novembro de 2025");
  });

  it("ao trocar para um mês em que o dia de hoje não aparece, nada fica destacado", async () => {
    renderCalendar("2026-11-22");
    await userEvent.click(screen.getByRole("button", { name: "Mês anterior" }));
    const table = screen.getByRole("table", { name: "Outubro de 2026" });
    expect(table.querySelectorAll("[aria-current='date']")).toHaveLength(0);
  });
});

describe("MonthCalendar — dias com conteúdo", () => {
  it("o dia com célula criada/alterada fica em negrito e clicável; os outros não", () => {
    renderCalendar("2026-11-22", [EVENT]);
    const day = screen.getByRole("button", { name: "Conteúdos de 22 de Novembro de 2026" });
    expect(day).toHaveTextContent("22");
    expect(day.className).toContain(calendarStyles.withEvents);
    expect(screen.queryByRole("button", { name: /Conteúdos de 23/ })).not.toBeInTheDocument();
  });

  it("clicar no dia abre o modal com Descrição - célula - primeira linha", async () => {
    renderCalendar("2026-11-22", [EVENT]);
    await userEvent.click(screen.getByRole("button", { name: "Conteúdos de 22 de Novembro de 2026" }));

    const dialog = screen.getByRole("dialog", { name: "Conteúdos de 22 de Novembro de 2026" });
    const link = within(dialog).getByRole("link", {
      name: "Aprendizado de Máquinas - COM410 - Turma 001 - 4 - 2. Conhecer os diferentes tipos de aprendizado;",
    });
    expect(link).toHaveAttribute("href", "/estudo/s1?celula=c1");
  });

  it("fechar o modal pelo Escape volta para o calendário", async () => {
    renderCalendar("2026-11-22", [EVENT]);
    await userEvent.click(screen.getByRole("button", { name: "Conteúdos de 22 de Novembro de 2026" }));
    expect(screen.getByRole("dialog", { name: "Conteúdos de 22 de Novembro de 2026" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("trocar de mês carrega os eventos daquele mês e memoriza o que já veio", async () => {
    loadMock.mockResolvedValue([{ ...EVENT, date: "2026-12-03", cellId: "c9", cellNumber: 9 }]);
    renderCalendar("2026-11-22", [EVENT]);

    await userEvent.click(screen.getByRole("button", { name: "Mês seguinte" }));
    await waitFor(() => expect(loadMock).toHaveBeenCalledWith(2026, 11));
    expect(
      await screen.findByRole("button", { name: "Conteúdos de 3 de Dezembro de 2026" }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Mês anterior" }));
    expect(loadMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Conteúdos de 22 de Novembro de 2026" })).toBeInTheDocument();
  });
});