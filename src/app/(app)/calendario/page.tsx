import { PageHeader } from "@/components/layout/PageHeader";
import { MonthCalendar } from "@/features/calendario/components/MonthCalendar";
import { monthOf } from "@/features/calendario/month";
import { listMonthEvents } from "@/features/calendario/queries";
import { requireUser } from "@/lib/current-user";
import { todayIso } from "@/lib/dates";

export const metadata = { title: "Calendário · StudyFlow" };

export default async function CalendarioPage() {
  await requireUser();
  const today = todayIso();
  const { year, month } = monthOf(today);
  return (
    <>
      <PageHeader title="Calendário" />
      <MonthCalendar today={today} initialEvents={await listMonthEvents(year, month)} />
    </>
  );
}