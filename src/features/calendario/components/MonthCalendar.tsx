"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
} from "@/components/ui/icons";
import { loadMonthEvents } from "../actions";
import { fullDayLabel, groupEventsByDay, type CalendarCellEvent, type CalendarEvent } from "../events";
import { addMonths, addYears, monthLabel, monthOf, monthWeeks, WEEKDAY_NAMES, type MonthRef } from "../month";
import styles from "./MonthCalendar.module.css";

type MonthCalendarProps = {
  /** AAAA-MM-DD de hoje, calculado no servidor: o destaque não depende do fuso do navegador. */
  today: string;
  /** Células criadas/alteradas no mês de hoje, carregadas pela página; os outros meses vêm pela action. */
  initialEvents: CalendarEvent[];
};

function monthKey({ year, month }: MonthRef): string {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

export function MonthCalendar({ today, initialEvents }: MonthCalendarProps) {
  const [view, setView] = useState<MonthRef>(() => monthOf(today));
  const [eventsByMonth, setEventsByMonth] = useState<Record<string, Record<string, CalendarCellEvent[]>>>(() => ({
    [monthKey(monthOf(today))]: groupEventsByDay(initialEvents),
  }));
  // Meses já pedidos (ou entregues): evita repetir a chamada a cada render.
  const requested = useRef(new Set([monthKey(monthOf(today))]));
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const headingId = useId();

  const key = monthKey(view);
  const dayEvents = eventsByMonth[key];

  useEffect(() => {
    if (dayEvents || requested.current.has(key)) return;
    requested.current.add(key);
    void loadMonthEvents(view.year, view.month)
      .then((events) => setEventsByMonth((current) => ({ ...current, [key]: groupEventsByDay(events) })))
      .catch(() => requested.current.delete(key));
  }, [dayEvents, key, view.year, view.month]);

  const label = monthLabel(view);
  const selectedEvents = (selectedDay && dayEvents?.[selectedDay]) || [];

  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.title}>
        {label}
      </h2>

      <table className={styles.grid} aria-labelledby={headingId}>
        <thead>
          <tr>
            {WEEKDAY_NAMES.map((weekday) => (
              <th key={weekday} scope="col">
                {weekday}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(view, today).map((week) => (
            <tr key={week[0].iso}>
              {week.map((day) => {
                const events = dayEvents?.[day.iso] ?? [];
                const cellClass = day.inMonth ? styles.cell : `${styles.cell} ${styles.outside}`;
                return (
                  <td key={day.iso} className={cellClass}>
                    {events.length > 0 ? (
                      <button
                        type="button"
                        className={`${styles.day} ${styles.withEvents} ${day.isToday ? styles.today : ""}`}
                        title={`${events.length} célula${events.length === 1 ? "" : "s"} de estudo`}
                        aria-label={`Conteúdos de ${fullDayLabel(day.iso)}`}
                        aria-current={day.isToday ? "date" : undefined}
                        onClick={() => setSelectedDay(day.iso)}
                      >
                        {day.day}
                      </button>
                    ) : (
                      <time
                        dateTime={day.iso}
                        aria-current={day.isToday ? "date" : undefined}
                        className={`${styles.day} ${day.isToday ? styles.today : ""}`}
                      >
                        {day.day}
                      </time>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <div className={styles.controls}>
        <div className={styles.group}>
          <Button
            variant="secondary"
            icon={<ChevronLeftIcon />}
            onClick={() => setView((current) => addMonths(current, -1))}
          >
            Mês anterior
          </Button>
          <Button
            variant="secondary"
            icon={<ChevronRightIcon className={styles.iconAfter} />}
            onClick={() => setView((current) => addMonths(current, 1))}
          >
            Mês seguinte
          </Button>
        </div>
        <div className={styles.group}>
          <Button
            variant="secondary"
            icon={<ChevronsLeftIcon />}
            onClick={() => setView((current) => addYears(current, -1))}
          >
            Ano anterior
          </Button>
          <Button
            variant="secondary"
            icon={<ChevronsRightIcon className={styles.iconAfter} />}
            onClick={() => setView((current) => addYears(current, 1))}
          >
            Ano seguinte
          </Button>
        </div>
      </div>

      <Modal
        open={selectedDay !== null}
        title={selectedDay ? `Conteúdos de ${fullDayLabel(selectedDay)}` : ""}
        size="wide"
        onClose={() => setSelectedDay(null)}
      >
        {selectedEvents.length === 0 ? (
          <p className={styles.modalEmpty}>Nenhuma célula neste dia.</p>
        ) : (
          <ul className={styles.eventList}>
            {selectedEvents.map((event) => {
              const text = `${event.studyDescricao} - ${event.cellNumber} - ${event.preview || "(célula sem texto)"}`;
              return (
                <li key={`${event.studyId}:${event.cellId}`}>
                  <Link
                    href={`/estudo/${encodeURIComponent(event.studyId)}?celula=${encodeURIComponent(event.cellId)}`}
                    className={styles.eventRow}
                    title={text}
                    onClick={() => setSelectedDay(null)}
                  >
                    {text}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Modal>
    </section>
  );
}