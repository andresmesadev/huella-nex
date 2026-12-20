"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect } from "react";
import { createAgendaReader, pollWhileVisible } from "@/lib/dashboard-polling";
import { CalendarPlus, ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AppointmentDetailDialog } from "@/components/dashboard/appointment-detail-dialog";
import {
  type TodayAppointment,
  formatStatus,
} from "@/lib/appointments";
import { getPetEmoji } from "@/lib/pets";
import { previewMonthAppointments } from "@/lib/calendar-preview";
import { useDashboardAccess } from "@/components/dashboard/dashboard-access-provider";
import { NewAppointmentDialog } from "@/components/dashboard/new-appointment-dialog";
import { filterOwnerAppointments } from "@/lib/contact-navigation";
import { occupiedHeight, professionalColumn, visibleAgendaAppointments } from "@/lib/agenda-display";

// ── Constants ─────────────────────────────────────────────────

const SLOT_H = 60; // px per hour
const DAY_NAMES_SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const DAY_NAMES_FULL  = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const MONTH_NAMES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
const MONTH_NAMES_SHORT = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];

type ViewMode = "month" | "week" | "day" | "scheduler";
type ClockMode = "24h" | "12h";

function fmtHour(h: number, clock: ClockMode): string {
  if (clock === "24h") return `${String(h).padStart(2, "0")}:00`;
  if (h === 0) return "12:00 am";
  if (h === 12) return "12:00 pm";
  return h < 12 ? `${h}:00 am` : `${h - 12}:00 pm`;
}

// ── Status colours ────────────────────────────────────────────

const STATUS_BG: Record<string, string> = {
  pending:     "bg-slate-100 border-l-slate-400",
  confirmed:   "bg-info-surface border-l-blue-400",
  arrived:     "bg-cyan-50 border-l-cyan-400",
  in_progress: "bg-warning-surface border-l-amber-400",
  completed:   "bg-success-surface border-l-green-400",
  cancelled:   "bg-danger-surface border-l-red-300 opacity-50",
  no_show:     "bg-danger-surface border-l-red-300 opacity-50",
};

const STATUS_DOT: Record<string, string> = {
  pending:     "bg-slate-400",
  confirmed:   "bg-blue-500",
  arrived:     "bg-cyan-500",
  in_progress: "bg-amber-500",
  completed:   "bg-green-500",
  cancelled:   "bg-red-400",
  no_show:     "bg-red-400",
};

// ── Date helpers ──────────────────────────────────────────────

function toBogota(iso: string): Date {
  return new Date(new Date(iso).getTime() - 5 * 3_600_000);
}

function ymdOf(iso: string): string {
  const b = toBogota(iso);
  return `${b.getUTCFullYear()}-${String(b.getUTCMonth()+1).padStart(2,"0")}-${String(b.getUTCDate()).padStart(2,"0")}`;
}

function todayYmd(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
}

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function mondayOf(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  const dow = d.getUTCDay(); // 0=Sun
  d.setUTCDate(d.getUTCDate() - ((dow + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function parseTimeToFrac(iso: string): number {
  const b = toBogota(iso);
  return b.getUTCHours() + b.getUTCMinutes() / 60;
}

// ── Appointment block (time-grid) ─────────────────────────────

function ApptBlock({ appt, topPx, heightPx, lane, lanes, onClick }: {
  appt: TodayAppointment; topPx: number; heightPx: number; lane: number; lanes: number; onClick: () => void;
}) {
  const bg = STATUS_BG[appt.status] ?? STATUS_BG.pending;
  const occupancy = appt.capacityMinutes ? ` · ${appt.staffName ?? "Sin asignar"} · ${appt.capacityMinutes} min` : "";
  return (
    <button
      onClick={onClick}
      style={{ top: topPx, height: Math.max(heightPx, 32), left: `calc(${lane * 100 / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
      aria-label={`${appt.petName}, propietario ${appt.clientName ?? appt.clientPhone}, servicio ${appt.serviceName ?? appt.serviceType}, ${formatStatus(appt.status)}${occupancy}`}
      title={`${appt.petName} · ${appt.clientName ?? appt.clientPhone} · ${appt.serviceName ?? appt.serviceType} · ${formatStatus(appt.status)}${occupancy}`}
      className={`absolute z-0 overflow-hidden rounded border-l-4 px-2 py-1 text-left text-xs leading-[13px] ${bg} hover:z-10 hover:shadow-md focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-teal-700 transition-shadow`}
    >
      <span className="block truncate font-semibold">
        {getPetEmoji(appt.petType)} {appt.petName}{occupancy}
      </span>
      <span className="block truncate text-muted-foreground">{appt.clientName ?? appt.clientPhone}</span>
      <span className="block truncate font-medium text-slate-700">{appt.serviceName ?? appt.serviceType}</span>
    </button>
  );
}

// ── Time grid (shared by Day, Week, Scheduler) ────────────────

function TimeGrid({
  hourStart: start, hourEnd: end, columns, apptsByCol, onSelect, clock = "24h",
}: {
  hourStart: number;
  hourEnd: number;
  columns: { id: string; label: string; sublabel?: string; isHighlight?: boolean }[];
  apptsByCol: Record<string, TodayAppointment[]>;
  onSelect: (a: TodayAppointment) => void;
  clock?: ClockMode;
}) {
  // La última recepción puede terminar fuera del horario de apertura.
  let hourStart = start, hourEnd = end, legacyOffset = 12;
  for (const appt of Object.values(apptsByCol).flat()) {
    if (!appt.capacityMinutes) continue;
    legacyOffset = 0;
    const at = parseTimeToFrac(appt.date);
    if (!Number.isFinite(at)) continue;
    hourStart = Math.min(hourStart, Math.floor(at));
    hourEnd = Math.max(hourEnd, Math.min(24, Math.ceil(at + appt.capacityMinutes / 60)));
  }
  const hours = Array.from({ length: hourEnd - hourStart }, (_, i) => hourStart + i);
  const gridH = hours.length * SLOT_H;

  function pos(appt: TodayAppointment) {
    const frac = parseTimeToFrac(appt.date);
    const top = (frac - hourStart) * SLOT_H + legacyOffset;
    return { top: isNaN(top) ? 12 : top, height: occupiedHeight(appt.capacityMinutes, SLOT_H) };
  }

  function laidOutAppointments(appts: TodayAppointment[]) {
    const positioned = appts.map((appt) => ({ appt, ...pos(appt), lane: 0, lanes: 1 }))
      .filter(({ top }) => top >= 0 && top <= gridH)
      .sort((a, b) => a.top - b.top || a.appt.id.localeCompare(b.appt.id));
    let group: typeof positioned = [];
    let groupEnd = -1;
    const flush = () => {
      if (!group.length) return;
      const laneEnds: number[] = [];
      for (const entry of group) {
        let lane = laneEnds.findIndex((end) => end <= entry.top);
        if (lane === -1) lane = laneEnds.length;
        laneEnds[lane] = entry.top + Math.max(entry.height, 32);
        entry.lane = lane;
      }
      for (const entry of group) entry.lanes = laneEnds.length;
      group = [];
    };
    for (const entry of positioned) {
      if (group.length && entry.top >= groupEnd) flush();
      group.push(entry);
      groupEnd = Math.max(groupEnd, entry.top + Math.max(entry.height, 32));
    }
    flush();
    return positioned;
  }

  const layouts = columns.map(column => laidOutAppointments(apptsByCol[column.id] ?? []));
  const minWidths = layouts.map(entries => entries.reduce((width, item) =>
    item.appt.capacityMinutes ? Math.max(width, item.lanes * 104) : width, columns.length === 1 ? 0 : 180));
  const gridTemplateColumns = "3rem " + minWidths.map(width => `minmax(${width}px, 1fr)`).join(" ");
  const minWidth = Math.max(columns.length === 1 ? 0 : 480, minWidths.reduce((sum, value) => sum + value, 48));

  return (
    <div role="region" aria-label="Calendario de citas" tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <div style={{ minWidth }}>
        {/* Column headers */}
        <div className="grid border-b sticky top-0 bg-background z-10" style={{ gridTemplateColumns }}>
          <div className="border-r" />
          {columns.map((col) => (
            <div key={col.id} className={`border-r last:border-r-0 py-3 px-2 text-center ${col.isHighlight ? "bg-primary/10 border-b-2 border-b-primary/50" : "border-b border-b-border"}`}>
              <p className={`text-xs font-semibold uppercase tracking-wide ${col.isHighlight ? "text-primary" : "text-muted-foreground"}`}>{col.label}</p>
              {col.sublabel && (
                <p className={`text-2xl font-bold mt-0.5 leading-tight ${col.isHighlight ? "text-primary" : ""}`}>
                  {col.isHighlight
                    ? <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground">{col.sublabel}</span>
                    : col.sublabel}
                </p>
              )}
            </div>
          ))}
        </div>

        {/* Time grid — extra top padding so first label isn't clipped */}
        <div className="relative grid pt-3" style={{ gridTemplateColumns, height: gridH + 12 }}>
          {/* Hour lines + labels (one per slot, label centered in slot) */}
          {hours.map((h) => (
            <div
              key={h}
              className="absolute left-0 right-0 border-t border-border/40 pointer-events-none"
              style={{ top: (h - hourStart) * SLOT_H + 12 }}
            >
              <span
                className="absolute left-0 w-14 pr-2 text-right text-[10px] text-muted-foreground"
                style={{ top: SLOT_H / 2 - 6 }}
              >
                {fmtHour(h, clock)}
              </span>
            </div>
          ))}

          {/* Gutter */}
          <div className="border-r" style={{ gridColumn: 1 }} />

          {/* Day/Staff columns */}
          {columns.map((col, i) => {
            return (
              <div
                key={col.id}
                className={`relative border-r last:border-r-0 ${col.isHighlight ? "bg-primary/[0.06]" : ""}`}
                style={{ gridColumn: i + 2 }}
              >
                {layouts[i].map(({ appt, top, height, lane, lanes }) => {
                  return (
                    <ApptBlock key={appt.id} appt={appt} topPx={top} heightPx={height} lane={lane} lanes={lanes} onClick={() => onSelect(appt)} />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Month view ────────────────────────────────────────────────

const MONTH_VISIBLE = 3;

function monthDayLabel(ymd: string) {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

function MonthView({
  year, month, appointments, today,
  onDayClick, onSelect,
}: {
  year: number; month: number; appointments: TodayAppointment[];
  today: string; onDayClick: (ymd: string) => void;
  onSelect: (appointment: TodayAppointment) => void;
}) {
  const firstDay = new Date(Date.UTC(year, month, 1));
  const firstDow = (firstDay.getUTCDay() + 6) % 7; // 0=Mon
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;

  // Group appointments by day
  const byDay: Record<string, TodayAppointment[]> = {};
  for (const appt of appointments) {
    const ymd = ymdOf(appt.date);
    byDay[ymd] = [...(byDay[ymd] ?? []), appt];
  }

  const cells = Array.from({ length: totalCells }, (_, i) => {
    const day = i - firstDow + 1;
    if (day < 1 || day > daysInMonth) return null;
    const ymd = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return { day, ymd, appts: byDay[ymd] ?? [] };
  });

  return (
    <div className="rounded-xl border bg-background overflow-hidden">
      {/* Day header */}
      <div className="grid grid-cols-7 border-b">
        {DAY_NAMES_SHORT.map((d) => (
          <div key={d} className="py-2 text-center text-xs font-semibold text-muted-foreground">{d}</div>
        ))}
      </div>
      {/* Cells */}
      <div className="grid grid-cols-7">
        {cells.map((cell, i) => {
          if (!cell) return <div key={i} aria-hidden="true" className="min-h-16 border-b border-r bg-muted/20 sm:min-h-[7.5rem] [&:nth-child(7n)]:border-r-0" />;
          const isToday = cell.ymd === today;
          const count = cell.appts.length;
          const dateLabel = monthDayLabel(cell.ymd);
          const hidden = count - MONTH_VISIBLE;
          return (
            <div
              key={cell.ymd}
              className={`relative min-h-16 border-b border-r sm:min-h-[7.5rem] [&:nth-child(7n)]:border-r-0 ${isToday ? "bg-primary/5" : ""}`}
            >
              {/* Toda la celda abre el día: objetivo táctil amplio también en celular. */}
              <button
                type="button"
                onClick={() => onDayClick(cell.ymd)}
                aria-label={`${dateLabel}: ${count === 0 ? "sin citas" : count === 1 ? "1 cita" : `${count} citas`}. Ver agenda del día`}
                aria-current={isToday ? "date" : undefined}
                className="absolute inset-0 flex flex-col items-start p-1.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
              >
                <span aria-hidden="true" className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${isToday ? "bg-primary text-primary-foreground" : "text-foreground"}`}>
                  {cell.day}
                </span>
                {count > 0 && (
                  <span aria-hidden="true" className="mt-auto self-center rounded-full bg-teal-100 px-1.5 text-[11px] font-semibold text-teal-900 sm:hidden">{count}</span>
                )}
              </button>
              {count > 0 && (
                <ul className="pointer-events-none relative mt-9 hidden space-y-1 px-1.5 pb-1.5 sm:block" aria-label={`Citas del ${dateLabel}`}>
                  {cell.appts.slice(0, MONTH_VISIBLE).map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        onClick={() => onSelect(a)}
                        aria-label={`${a.petName}, ${a.serviceName ?? a.serviceType}, ${formatStatus(a.status)}. Abrir cita`}
                        className="pointer-events-auto flex min-h-6 w-full items-center gap-1 rounded bg-muted/70 px-1 text-left hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
                      >
                        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[a.status] ?? "bg-slate-400"}`} />
                        <span aria-hidden="true" className="truncate text-xs leading-tight">{getPetEmoji(a.petType)} {a.petName}</span>
                      </button>
                    </li>
                  ))}
                  {hidden > 0 && (
                    <li>
                      <button
                        type="button"
                        onClick={() => onDayClick(cell.ymd)}
                        aria-label={`Ver ${hidden} ${hidden === 1 ? "cita más" : "citas más"} del ${dateLabel}`}
                        className="pointer-events-auto inline-flex min-h-6 items-center rounded px-1 text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-teal-700"
                      >
                        +{hidden} más
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────

type WeekData = {
  weekStart: string;
  mondayYmd: string;
  appointments: TodayAppointment[];
};

export function WeekCalendar({
  data,
  hourStart = 8,
  hourEnd = 18,
  preview = false,
  owner,
}: {
  data: WeekData;
  hourStart?: number;
  hourEnd?: number;
  preview?: boolean;
  owner?: { id: string; name: string };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedTenant = searchParams.get("tenant");
  const [view, setView] = useState<ViewMode>("week");
  const [clock, setClock] = useState<ClockMode>("12h");
  const [selected, setSelected] = useState<TodayAppointment | null>(null);
  const [updatedAppointments, setUpdatedAppointments] = useState<Record<string, TodayAppointment>>({});
  const [removedAppointments, setRemovedAppointments] = useState<Set<string>>(() => new Set());
  const access = useDashboardAccess();
  const [creating, setCreating] = useState(() => !preview && searchParams.get("new") === "1");
  const [createdVersion, setCreatedVersion] = useState(0);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (window.matchMedia("(max-width: 639px)").matches) setView("day");
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function closeCreate() {
    setCreating(false);
    if (searchParams.get("new") === "1") {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("new");
      router.replace(`/dashboard/calendar${params.size ? `?${params.toString()}` : ""}`, { scroll: false });
    }
  }

  const [readAgenda] = useState(createAgendaReader);
  useEffect(() => {
    if (preview) return;
    return pollWhileVisible(() => router.refresh(), 60_000);
  }, [router, preview]);

  const { mondayYmd } = data;
  const appointments = filterOwnerAppointments(visibleAgendaAppointments(data.appointments.filter(a => !removedAppointments.has(a.id)).map((appointment) => updatedAppointments[appointment.id] ?? appointment)), owner?.id);
  const today = todayYmd();

  // Current day for Day/Scheduler view — default to today if within week, else monday
  const [currentDay, setCurrentDay] = useState<string>(() => {
    const days = Array.from({ length: 7 }, (_, i) => addDays(mondayYmd, i));
    const requestedDay = searchParams.get("date");
    return requestedDay && days.includes(requestedDay) ? requestedDay : days.includes(today) ? today : mondayYmd;
  });

  // Current month for Month view
  const [monthDate, setMonthDate] = useState(() => {
    const d = new Date(`${mondayYmd}T12:00:00Z`);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
  });

  // La vista "Mes" no puede depender solo de `appointments` (citas de la
  // semana del server component) — necesita las citas de todo el mes.
  const [monthResult, setMonthResult] = useState<{
    key: string;
    appointments: TodayAppointment[];
    error: boolean;
  } | null>(null);
  const monthKey = `${selectedTenant ?? "current"}:${monthDate.year}-${monthDate.month}`;
  const visibleMonthResult = preview
    ? { key: monthKey, appointments: previewMonthAppointments(monthDate.year, monthDate.month), error: false }
    : monthResult;
  const monthAppointments = filterOwnerAppointments(visibleAgendaAppointments(visibleMonthResult?.appointments.filter(a => !removedAppointments.has(a.id)).map((appointment) => updatedAppointments[appointment.id] ?? appointment) ?? []), owner?.id);

  useEffect(() => {
    if (view !== "month" || preview) return;
    const controller = new AbortController();
    const key = `${selectedTenant ?? "current"}:${monthDate.year}-${monthDate.month}`;
    const params = new URLSearchParams({ year: String(monthDate.year), month: String(monthDate.month) });
    if (selectedTenant) params.set("tenantId", selectedTenant);
    readAgenda(`/api/proxy/dashboard/appointments/month?${params}`, controller.signal)
      .then((res) => {
        if (!res.ok) throw new Error("No se pudo cargar el mes");
        return res.json();
      })
      .then((json) => {
        if (!controller.signal.aborted) {
          if (!Array.isArray(json?.appointments)) throw new Error("Respuesta inválida");
          setMonthResult({ key, appointments: json.appointments, error: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMonthResult({ key, appointments: [], error: true });
      });
    return () => {
      controller.abort();
    };
  }, [view, monthDate.year, monthDate.month, preview, createdVersion, selectedTenant, readAgenda]);

  function navigate(ymd: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("date", ymd);
    router.push(`/dashboard/calendar?${params.toString()}`);
  }

  function clearOwnerFilter() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("client");
    router.push(`/dashboard/calendar${params.size ? `?${params}` : ""}`);
  }

  // Week days
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(mondayYmd, i));

  // Group by day
  const byDay: Record<string, TodayAppointment[]> = {};
  for (const ymd of weekDays) byDay[ymd] = [];
  for (const a of appointments) {
    const ymd = ymdOf(a.date);
    if (byDay[ymd]) byDay[ymd].push(a);
  }

  // Scheduler: group by staff
  const staffSet = new Map<string, string>([["unassigned", "Sin asignar"]]);
  for (const a of appointments) {
    staffSet.set(professionalColumn(a), a.staffName ?? "Sin asignar");
  }
  const staffCols = Array.from(staffSet.keys());

  const byStaff: Record<string, TodayAppointment[]> = {};
  for (const col of staffCols) byStaff[col] = [];
  for (const a of appointments) {
    if (ymdOf(a.date) !== currentDay) continue;
    const key = professionalColumn(a);
    byStaff[key]?.push(a);
  }

  // Week label
  const mon = new Date(`${mondayYmd}T12:00:00Z`);
  const sun = new Date(`${addDays(mondayYmd, 6)}T12:00:00Z`);
  const weekLabel =
    mon.getUTCMonth() === sun.getUTCMonth()
      ? `${mon.getUTCDate()}–${sun.getUTCDate()} de ${MONTH_NAMES[mon.getUTCMonth()]} ${sun.getUTCFullYear()}`
      : `${mon.getUTCDate()} ${MONTH_NAMES_SHORT[mon.getUTCMonth()]} – ${sun.getUTCDate()} ${MONTH_NAMES_SHORT[sun.getUTCMonth()]} ${sun.getUTCFullYear()}`;

  // Day label
  const dayD = new Date(`${currentDay}T12:00:00Z`);
  const dayLabel = `${DAY_NAMES_FULL[(dayD.getUTCDay() + 6) % 7]} ${dayD.getUTCDate()} de ${MONTH_NAMES[dayD.getUTCMonth()]} ${dayD.getUTCFullYear()}`;

  // Month label
  const monthLabel = `${MONTH_NAMES[monthDate.month]} ${monthDate.year}`;

  function prevPeriod() {
    if (view === "month") {
      const m = monthDate.month === 0 ? 11 : monthDate.month - 1;
      const y = monthDate.month === 0 ? monthDate.year - 1 : monthDate.year;
      setMonthDate({ year: y, month: m });
    } else if (view === "day" || view === "scheduler") {
      const prev = addDays(currentDay, -1);
      setCurrentDay(prev);
      navigate(mondayOf(prev));
    } else {
      navigate(addDays(mondayYmd, -7));
    }
  }

  function nextPeriod() {
    if (view === "month") {
      const m = monthDate.month === 11 ? 0 : monthDate.month + 1;
      const y = monthDate.month === 11 ? monthDate.year + 1 : monthDate.year;
      setMonthDate({ year: y, month: m });
    } else if (view === "day" || view === "scheduler") {
      const next = addDays(currentDay, 1);
      setCurrentDay(next);
      navigate(mondayOf(next));
    } else {
      navigate(addDays(mondayYmd, 7));
    }
  }

  function goToday() {
    setCurrentDay(today);
    const [year, month] = today.split("-").map(Number);
    setMonthDate({ year, month: month - 1 });
    navigate(mondayOf(today));
  }

  const periodLabel = view === "month" ? monthLabel : view === "week" ? weekLabel : dayLabel;

  // Week columns for TimeGrid
  const weekColumns = weekDays.map((ymd, i) => {
    const d = new Date(`${ymd}T12:00:00Z`);
    return {
      id: ymd,
      label: DAY_NAMES_SHORT[i],
      sublabel: String(d.getUTCDate()),
      isHighlight: ymd === today,
    };
  });

  // Day column for TimeGrid
  const dayColumns = [{
    id: currentDay,
    label: DAY_NAMES_FULL[(dayD.getUTCDay() + 6) % 7],
    sublabel: String(dayD.getUTCDate()),
    isHighlight: currentDay === today,
  }];

  // Scheduler columns
  const schedulerColumns = staffCols.map((id) => ({
    id,
    label: staffSet.get(id)!,
    isHighlight: false,
  }));

  return (
    <>
      {selected && <AppointmentDetailDialog appointment={selected} readOnly={preview} onClose={() => setSelected(null)} onDeleted={id => { setRemovedAppointments(current => new Set([...current, id])); setSelected(null); router.refresh(); }} onUpdated={(updated) => {
        setSelected(updated);
        setUpdatedAppointments((current) => ({ ...current, [updated.id]: updated }));
        router.refresh();
      }} />}
      {creating && access?.capabilities.schedule && <NewAppointmentDialog readAgenda={readAgenda} initialClientId={owner?.id} initialDate={view === "month" ? `${monthDate.year}-${String(monthDate.month + 1).padStart(2, "0")}-01` : currentDay} onClose={closeCreate} onCreated={() => {
        closeCreate();
        setCreatedVersion((version) => version + 1);
        router.refresh();
      }} />}

      {owner && <section aria-label="Filtro de propietario" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4"><div><h2 className="font-semibold text-teal-950">Agenda de {owner.name}</h2><p className="mt-1 text-sm text-teal-900">Solo sus citas del período seleccionado, en todas las vistas.</p></div><Button variant="outline" className="min-h-11 bg-white" onClick={clearOwnerFilter}>Ver toda la agenda</Button></section>}

      {/* Toolbar */}
      <div className="mb-4 space-y-4 rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Cambiar período de agenda" className="order-2 flex items-center gap-2 sm:order-1">
            <Button variant="outline" size="icon" className="size-11" onClick={prevPeriod} aria-label="Período anterior">
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            </Button>
            <button
              type="button"
              onClick={goToday}
              className="min-h-11 rounded-lg border border-border px-4 text-sm font-semibold transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Hoy
            </button>
            <Button variant="outline" size="icon" className="size-11" onClick={nextPeriod} aria-label="Período siguiente">
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
          <div className="order-1 flex w-full flex-wrap items-center justify-between gap-3 sm:order-2 sm:w-auto sm:flex-1 sm:justify-end">
            <span aria-live="polite" aria-atomic="true" className="text-base font-bold text-foreground sm:text-lg">{periodLabel}</span>
            {!preview && access?.capabilities.schedule && <Button type="button" size="sm" className="min-h-11" onClick={() => setCreating(true)}>
              <CalendarPlus className="mr-2 h-4 w-4" /> Nueva cita
            </Button>}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div role="group" aria-label="Vista de agenda" className="grid w-full grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1 sm:flex sm:w-auto">
            {(["month", "week", "day", "scheduler"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                aria-pressed={view === v}
                className={`min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
              >
                {v === "month" ? "Mes" : v === "week" ? "Semana" : v === "day" ? "Día" : "Por profesional"}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Formato de hora" className="flex shrink-0 gap-1 rounded-xl bg-muted/60 p-1">
            {(["12h", "24h"] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setClock(c)}
                aria-pressed={clock === c}
                className={`min-h-11 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${clock === c ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* View content */}
      {view === "month" && visibleMonthResult?.key !== monthKey && (
        <div role="status" className="rounded-2xl border border-border bg-white p-8 text-center text-sm text-muted-foreground">Cargando citas del mes…</div>
      )}

      {view === "month" && visibleMonthResult?.key === monthKey && visibleMonthResult.error && (
        <div role="alert" className="rounded-2xl border border-warning-border bg-warning-surface p-6 text-sm text-amber-950">
          No se pudieron cargar las citas de este mes. Selecciona otro período o vuelve a abrir Mes para intentarlo de nuevo.
        </div>
      )}

      {view === "month" && visibleMonthResult?.key === monthKey && !visibleMonthResult.error && (
        <MonthView
          year={monthDate.year}
          month={monthDate.month}
          appointments={monthAppointments}
          today={today}
          onSelect={setSelected}
          onDayClick={(ymd) => {
            setCurrentDay(ymd);
            setView("day");
            navigate(mondayOf(ymd));
          }}
        />
      )}

      {view === "week" && (
        <TimeGrid
          hourStart={hourStart}
          hourEnd={hourEnd}
          columns={weekColumns}
          apptsByCol={byDay}
          onSelect={setSelected}
          clock={clock}
        />
      )}

      {view === "day" && (
        <>
          {/* Day selector within week */}
          <div role="group" aria-label="Días de la semana" className="mb-3 flex gap-1 overflow-x-auto pb-1">
            {weekDays.map((ymd, i) => {
              const d = new Date(`${ymd}T12:00:00Z`);
              const isActive = ymd === currentDay;
              const isToday = ymd === today;
              const count = byDay[ymd]?.length ?? 0;
              return (
                <button
                  key={ymd}
                  type="button"
                  aria-pressed={isActive}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${DAY_NAMES_FULL[i]}, ${ymd}: ${count} citas`}
                  onClick={() => setCurrentDay(ymd)}
                  className={`flex flex-col items-center rounded-xl px-3 py-2 min-h-14 min-w-[48px] shrink-0 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${isActive ? "bg-primary text-primary-foreground" : isToday ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}
                >
                  <span className="text-[10px] font-medium">{DAY_NAMES_SHORT[i]}</span>
                  <span className="text-lg font-bold leading-tight">{d.getUTCDate()}</span>
                  {count > 0 && (
                    <span className={`mt-0.5 h-1.5 w-1.5 rounded-full ${isActive ? "bg-primary-foreground" : "bg-primary"}`} />
                  )}
                </button>
              );
            })}
          </div>
          <TimeGrid
            hourStart={hourStart}
            hourEnd={hourEnd}
            columns={dayColumns}
            apptsByCol={{ [currentDay]: byDay[currentDay] ?? [] }}
            onSelect={setSelected}
            clock={clock}
          />
        </>
      )}

      {view === "scheduler" && (
        <>
          {/* Day selector */}
          <div role="group" aria-label="Días de la semana" className="mb-3 flex gap-1 overflow-x-auto pb-1">
            {weekDays.map((ymd, i) => {
              const d = new Date(`${ymd}T12:00:00Z`);
              const isActive = ymd === currentDay;
              const isToday = ymd === today;
              const count = byDay[ymd]?.length ?? 0;
              return (
                <button
                  key={ymd}
                  type="button"
                  aria-pressed={isActive}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${DAY_NAMES_FULL[i]}, ${ymd}: ${count} citas`}
                  onClick={() => setCurrentDay(ymd)}
                  className={`flex flex-col items-center rounded-xl px-3 py-2 min-h-14 min-w-[48px] shrink-0 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${isActive ? "bg-primary text-primary-foreground" : isToday ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}
                >
                  <span className="text-[10px] font-medium">{DAY_NAMES_SHORT[i]}</span>
                  <span className="text-lg font-bold leading-tight">{d.getUTCDate()}</span>
                  {count > 0 && (
                    <span className={`mt-0.5 h-1.5 w-1.5 rounded-full ${isActive ? "bg-primary-foreground" : "bg-primary"}`} />
                  )}
                </button>
              );
            })}
          </div>
          {staffCols.length === 1 && (byDay[currentDay]?.length ?? 0) === 0 ? (
            <div className="rounded-xl border bg-background p-8 text-center text-sm text-muted-foreground">
              Sin citas asignadas para este día.
            </div>
          ) : (
            <TimeGrid
              hourStart={hourStart}
              hourEnd={hourEnd}
              columns={schedulerColumns}
              apptsByCol={byStaff}
              onSelect={setSelected}
              clock={clock}
            />
          )}
        </>
      )}

      {/* Legend */}
      <div role="group" aria-label="Estados de las citas" className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {(["pending","confirmed","arrived","in_progress","completed","no_show"] as const).map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${STATUS_DOT[s]}`} />
            {formatStatus(s)}
          </span>
        ))}
      </div>
    </>
  );
}
