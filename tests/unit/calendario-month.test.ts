import { describe, expect, it } from "vitest";
import {
  WEEKDAY_NAMES,
  addMonths,
  addYears,
  monthLabel,
  monthOf,
  monthWeeks,
} from "@/features/calendario/month";

describe("monthOf", () => {
  it("lê o ano e o mês (0 a 11) de uma data ISO", () => {
    expect(monthOf("2026-11-22")).toEqual({ year: 2026, month: 10 });
    expect(monthOf("2027-01-01")).toEqual({ year: 2027, month: 0 });
  });
});

describe("monthLabel", () => {
  it("escreve o mês por extenso com o ano", () => {
    expect(monthLabel({ year: 2026, month: 10 })).toBe("Novembro de 2026");
    expect(monthLabel({ year: 2027, month: 0 })).toBe("Janeiro de 2027");
  });
});

describe("addMonths", () => {
  it("anda um mês para a frente e para trás", () => {
    expect(addMonths({ year: 2026, month: 10 }, 1)).toEqual({ year: 2026, month: 11 });
    expect(addMonths({ year: 2026, month: 10 }, -1)).toEqual({ year: 2026, month: 9 });
  });

  it("vira o ano ao passar de dezembro/janeiro", () => {
    expect(addMonths({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
    expect(addMonths({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 });
  });

  it("aceita vários meses de uma vez", () => {
    expect(addMonths({ year: 2026, month: 10 }, 14)).toEqual({ year: 2028, month: 0 });
    expect(addMonths({ year: 2026, month: 0 }, -13)).toEqual({ year: 2024, month: 11 });
  });
});

describe("addYears", () => {
  it("muda só o ano, mantendo o mês", () => {
    expect(addYears({ year: 2026, month: 10 }, 1)).toEqual({ year: 2027, month: 10 });
    expect(addYears({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 0 });
  });
});

describe("weekday names", () => {
  it("são sete, começando no domingo", () => {
    expect(WEEKDAY_NAMES).toHaveLength(7);
    expect(WEEKDAY_NAMES[0]).toBe("Dom");
    expect(WEEKDAY_NAMES[6]).toBe("Sáb");
  });
});

describe("monthWeeks", () => {
  // Abril de 2026 começa numa quarta-feira e tem 30 dias: 3 + 30 = 33 células → 5 semanas.
  const abril = { year: 2026, month: 3 };

  it("devolve semanas completas, de domingo a sábado", () => {
    const weeks = monthWeeks(abril, "2026-04-10");
    expect(weeks).toHaveLength(5);
    for (const week of weeks) expect(week).toHaveLength(7);
  });

  it("começa no domingo anterior ao dia 1 e termina no sábado que fecha a última semana", () => {
    const weeks = monthWeeks(abril, "2026-04-10");
    expect(weeks[0][0].iso).toBe("2026-03-29");
    expect(weeks[4][6].iso).toBe("2026-05-02");
  });

  it("marca como fora do mês só os dias das bordas", () => {
    const days = monthWeeks(abril, "2026-04-10").flat();
    expect(days.filter((day) => day.inMonth)).toHaveLength(30);
    expect(days[0]).toMatchObject({ iso: "2026-03-29", inMonth: false, day: 29 });
    expect(days[3]).toMatchObject({ iso: "2026-04-01", inMonth: true, day: 1 });
    expect(days[32]).toMatchObject({ iso: "2026-04-30", inMonth: true, day: 30 });
  });

  it("marca só o dia de hoje", () => {
    const days = monthWeeks({ year: 2026, month: 10 }, "2026-11-22").flat();
    expect(days.filter((day) => day.isToday).map((day) => day.iso)).toEqual(["2026-11-22"]);
  });

  it("não marca hoje quando o mês visto é outro", () => {
    const days = monthWeeks({ year: 2026, month: 9 }, "2026-11-22").flat();
    expect(days.some((day) => day.isToday)).toBe(false);
  });

  it("fevereiro de ano bissexto tem 29 dias", () => {
    const days = monthWeeks({ year: 2028, month: 1 }, "2028-02-01").flat();
    expect(days.filter((day) => day.inMonth)).toHaveLength(29);
    expect(days.some((day) => day.iso === "2028-02-29" && day.inMonth)).toBe(true);
  });

  it("fevereiro que começa no domingo ocupa exatamente 4 semanas", () => {
    expect(monthWeeks({ year: 2026, month: 1 }, "2026-02-01")).toHaveLength(4);
  });
});