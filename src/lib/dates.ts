const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatDateBR(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

/** Formata um instante ISO completo (`Date#toISOString`) como DD/MM/AAAA na data local; "—" se não for uma data válida. */
export function formatDateTimeBR(isoDatetime: string): string {
  const date = new Date(isoDatetime);
  if (Number.isNaN(date.getTime())) return "—";
  return formatDateBR(toIsoDate(date));
}

export function toIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

/** Instante atual em ISO completo (UTC), formato das datas de criação/alteração das células. */
export function nowIso(): string {
  return new Date().toISOString();
}

export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}
