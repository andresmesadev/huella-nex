"use client";
import { useGroomerSelection } from './use-groomer-selection';
import { AppointmentPaymentLink } from './appointment-payment-link';

import { useEffect, useRef, useState } from "react";
import { createAgendaReader, pollWhileVisible } from "@/lib/dashboard-polling";
import Link from "next/link";
import { groomingListFilters } from "@/lib/list-continuity";
import { useListContinuity } from "@/lib/use-list-continuity";
import { CalendarPlus, CheckCheck, Clock3, Scissors, Search, StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppointmentDetailDialog } from "@/components/dashboard/appointment-detail-dialog";
import { NewAppointmentDialog } from "@/components/dashboard/new-appointment-dialog";
import { GroomingNotesDialog } from "@/components/dashboard/grooming-notes-dialog";
import { GroomingAssignmentDialog } from "@/components/dashboard/grooming-assignment-dialog";
import { GroomingCloseDialog } from "@/components/dashboard/grooming-close-dialog";
import { GroomingSecondaryActions } from "@/components/dashboard/grooming-secondary-actions";
import { useDashboardAccess } from "@/components/dashboard/dashboard-access-provider";
import { proxyUrl } from "@/lib/api";
import { arrivalWindowExpired, formatColombiaDateTime, formatService, formatStatus, type TodayAppointment } from "@/lib/appointments";
import { GROOMING_STAGES, groomingIsArchived, groomingPriority, groomingStage, type GroomingVisit } from "@/lib/grooming";
import { getPetEmoji } from "@/lib/pets";

type ListResult = { key: string; appointments: GroomingVisit[]; hasMore: boolean; error: string | null };

export function GroomingView({ initialVisits, initialHasMore, initialError, tenantId }: {
  initialVisits: GroomingVisit[]; initialHasMore: boolean; initialError: string | null; tenantId?: string;
}) {
  const access = useDashboardAccess();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
  const [term, setTerm] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<ListResult>({ key: `${today}::0`, appointments: initialVisits, hasMore: initialHasMore, error: initialError });
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [staffError, setStaffError] = useState(false);
  const [staffLoading, setStaffLoading] = useState(true);
  const [staffRefresh, setStaffRefresh] = useState(0);
  const [assignmentVisit, setAssignmentVisit] = useState<GroomingVisit | null>(null);
  const [priceEditing, setPriceEditing] = useState(false);
  const [notesVisit, setNotesVisit] = useState<GroomingVisit | null>(null);
  const [detailVisit, setDetailVisit] = useState<GroomingVisit | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ visit: GroomingVisit; action: "complete" | "delivery" } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const continuity = useListContinuity("grooming", groomingListFilters({}, today, null), raw => groomingListFilters(raw, today, staffLoading || staffError ? null : staff.map(person => person.id)));
  const { date, q: search, stage, view, staff: staffFilter } = continuity.filters;
  const key = `${date}:${term}:${refresh}`;
  const setDate = (date: string) => continuity.update({ date });
  const setStage = (stage: string) => continuity.update({ stage });
  const setView = (view: string) => continuity.update({ view, stage: "all" });
  const setStaffFilter = (staff: string) => continuity.update({ staff });
  const bootstrapped = useRef(false);
  const [readAgenda] = useState(createAgendaReader);
  const loading = result.key !== key;

  useEffect(() => { const timer = setTimeout(() => setTerm(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    return pollWhileVisible(() => {
      setNow(Date.now());
      if (!loading && !busy && !notesVisit && !detailVisit && !assignmentVisit && !confirm && !newOpen) setRefresh((value) => value + 1);
    }, 60_000);
  }, [loading, busy, notesVisit, detailVisit, assignmentVisit, confirm, newOpen]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (tenantId) params.set("tenantId", tenantId);
    void fetch(proxyUrl(`/api/dashboard/staff${params.size ? `?${params}` : ""}`), { cache: "no-store", signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error(); return response.json() as Promise<{ id: string; name: string; role: string; active: boolean }[]>; })
      .then((rows) => { if (!controller.signal.aborted) { setStaff(rows.filter((item) => item.role === "groomer" && item.active)); setStaffError(false); } })
      .catch(() => { if (!controller.signal.aborted) setStaffError(true); })
      .finally(() => { if (!controller.signal.aborted) setStaffLoading(false); });
    return () => controller.abort();
  }, [tenantId, staffRefresh]);
  useEffect(() => {
    if (!continuity.ready) return;
    if (!bootstrapped.current) {
      bootstrapped.current = true;
      if (key === `${today}::0`) return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({ date });
    if (term.length >= 2) params.set("search", term);
    if (tenantId) params.set("tenantId", tenantId);
    void readAgenda(proxyUrl(`/api/dashboard/grooming/appointments?${params}`), controller.signal)
      .then(async (response) => {
        const payload = await response.json() as { appointments?: GroomingVisit[]; hasMore?: boolean; error?: string };
        if (!response.ok || !Array.isArray(payload.appointments)) throw new Error(payload.error ?? "No se pudieron cargar las citas.");
        if (!controller.signal.aborted) setResult({ key, appointments: payload.appointments, hasMore: Boolean(payload.hasMore), error: null });
      })
      .catch((cause) => { if (!controller.signal.aborted) setResult({ key, appointments: [], hasMore: false, error: cause instanceof Error ? cause.message : "Intenta de nuevo." }); });
    return () => controller.abort();
  }, [date, term, refresh, tenantId, key, today, continuity.ready, readAgenda]);

  function updateVisit(updated: GroomingVisit) {
    setResult((current) => ({ ...current, appointments: current.appointments.map((item) => item.id === updated.id ? updated : item) }));
    setDetailVisit(null);
    setNotesVisit((current) => current?.id === updated.id ? updated : current);
  }

  const groomerSelection = useGroomerSelection(updateVisit);
  async function advance(visit: GroomingVisit, action: "confirmed" | "arrived" | "in_progress" | "complete" | "delivery") {
    setBusy(visit.id);
    setActionError(null);
    setNotice(null);
    try {
      const params = new URLSearchParams();
      if (tenantId) params.set("tenantId", tenantId);
      const endpoint = action === "delivery" ? `/api/dashboard/grooming/appointments/${visit.id}/delivery` : `/api/dashboard/appointments/${visit.id}${action === "complete" ? "/complete" : ""}`;
      const response = await fetch(proxyUrl(`${endpoint}${params.size ? `?${params}` : ""}`), {
        method: ["complete", "delivery"].includes(action) ? "POST" : "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(["complete", "delivery"].includes(action) ? {} : { status: action }),
      });
      const payload = await response.json() as Partial<GroomingVisit> & { error?: string; code?: string; choices?: { id: string; name: string }[] };
      if (!response.ok && groomerSelection.ask(visit, payload, () => void advance(visit, action))) { setConfirm(null); return; }
      if (!response.ok) throw new Error(payload.error ?? "Intenta de nuevo.");
      updateVisit({ ...visit, ...payload } as GroomingVisit);
      if (action === "in_progress") setNotesVisit(null);
      setConfirm(null);
      setNotice(action === "delivery" ? `Entrega de ${visit.petName} registrada.` : action === "complete" ? `${visit.petName}: servicio terminado, pendiente de entrega.` : `Estado de ${visit.petName} actualizado.`);
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "No se pudo actualizar la cita."); }
    finally { setBusy(null); }
  }

  const filtered = result.appointments.filter((item) => staffFilter === "all" || (staffFilter === "unassigned" ? !item.staffId : item.staffId === staffFilter));
  const scoped = filtered.filter((item) => view === "all" || (view === "history" ? groomingIsArchived(item) : !groomingIsArchived(item)));
  const visible = scoped.filter((item) => stage === "all" || groomingStage(item, today) === stage).sort((a, b) => view === "history" ? new Date(b.date).getTime() - new Date(a.date).getTime() : groomingPriority(a) - groomingPriority(b) || new Date(a.date).getTime() - new Date(b.date).getTime());
  const scopeLabel = term.length >= 2 ? "Resultados de todas las fechas" : `Citas del ${new Date(`${date}T12:00:00Z`).toLocaleDateString("es-CO", { dateStyle: "long", timeZone: "UTC" })}`;
  const agendaHref = `/dashboard/calendar${tenantId ? `?tenant=${encodeURIComponent(tenantId)}` : ""}`;

  if (!continuity.ready) return <p role="status">Preparando filtros de Peluquería…</p>;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-xl text-sm text-muted-foreground">Recibe la mascota, registra el baño o corte y confirma su entrega al propietario.</p><div className="flex flex-wrap items-center gap-2"><Button className="min-h-11" disabled={!access?.capabilities.schedule} onClick={() => setNewOpen(true)}><CalendarPlus className="size-4" /> Nueva cita</Button></div></div>
    <section className="overflow-hidden rounded-2xl border bg-white" aria-labelledby="grooming-list-title">
      <div className="space-y-3 border-b p-5 sm:p-6">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 basis-64 flex-1"><label htmlFor="grooming-search" className="mb-1.5 block text-sm font-semibold">Buscar mascota o propietario</label><div className="relative"><Search aria-hidden className="absolute left-3 top-3.5 size-4 text-muted-foreground" /><input id="grooming-search" type="search" value={search} onChange={(event) => { continuity.update({ q: event.target.value, view: event.target.value.trim().length >= 2 ? "all" : "active", stage: "all" }, "replace"); }} maxLength={80} placeholder="Ej. Toby o Ana García" className="min-h-11 w-full rounded-lg border bg-white py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600" /></div></div>
          <Button className="min-h-11" variant="outline" onClick={() => { continuity.clear(); setTerm(""); setRefresh((value) => value + 1); }}>Hoy</Button>
          <Button className="min-h-11" variant="outline" disabled={loading || Boolean(busy)} onClick={() => setRefresh((value) => value + 1)}>Actualizar</Button>
        </div>
        <details className="border-t pt-2">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Más filtros{(staffFilter !== "all" || view !== "active" || date !== today) && <span className="ml-2 text-xs font-normal text-muted-foreground">Filtros activos</span>}</summary>
          <div className="space-y-3 pb-2 pt-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="min-w-0 text-sm font-semibold">Día de atención<input id="grooming-date" type="date" disabled={term.length >= 2} value={date} onChange={(event) => { if (event.target.value) setDate(event.target.value); }} className="mt-2 min-h-11 min-w-0 w-full rounded-lg border bg-white px-3 text-sm disabled:bg-muted" /></label>
              <label className="min-w-0 text-sm font-semibold">Peluquero responsable<select id="grooming-staff" value={staffFilter} onChange={(event) => setStaffFilter(event.target.value)} className="mt-2 min-h-11 min-w-0 w-full rounded-lg border bg-white px-3 text-sm"><option value="all">Todos</option><option value="unassigned">Sin asignar</option>{staff.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            </div>
            <div role="group" aria-label="Vista de atenciones" className="flex flex-wrap gap-2">{([{ value: "active", label: "Atenciones pendientes" }, { value: "history", label: "Entregadas y ausencias" }, { value: "all", label: "Todas las visitas" }] as const).map(item => <button key={item.value} type="button" aria-pressed={view === item.value} onClick={() => setView(item.value)} className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium ${view === item.value ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{item.label}<span className="ml-2 tabular-nums">{loading ? "—" : filtered.filter(visit => item.value === "all" || (item.value === "history" ? groomingIsArchived(visit) : !groomingIsArchived(visit))).length}</span></button>)}</div>
            <Button variant="ghost" className="min-h-11" onClick={() => { continuity.clear(); setTerm(""); }}>Limpiar filtros</Button>
          </div>
        </details>
        {staffError && <div role="status" className="text-sm text-warning">No se pudieron cargar los peluqueros. <Button className="min-h-11" size="sm" variant="outline" onClick={() => { setStaffLoading(true); setStaffRefresh(value => value + 1); }}>Reintentar equipo</Button></div>}
        <div role="group" className="flex flex-wrap gap-2 border-t pt-3" aria-label="Etapa de peluquería"><button type="button" aria-pressed={stage === "all"} onClick={() => setStage("all")} className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium ${stage === "all" ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>Todas</button>{GROOMING_STAGES.filter(label => (view === "all" || (view === "history" ? ["Entregadas", "Canceladas / No asistieron"].includes(label) : !["Entregadas", "Canceladas / No asistieron"].includes(label))) && (["Por recibir", "En espera", "En baño o corte", "Listas para entrega"].includes(label) || scoped.some(item => groomingStage(item, today) === label))).map(label => <button type="button" key={label} aria-pressed={stage === label} onClick={() => setStage(stage === label ? "all" : label)} className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-medium ${stage === label ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{label}<span className="ml-2 tabular-nums">{loading ? "—" : scoped.filter(item => groomingStage(item, today) === label).length}</span></button>)}</div>
      </div>
      <div className="border-b bg-slate-50 px-5 py-3 sm:px-6"><h2 id="grooming-list-title" className="text-sm font-semibold">{scopeLabel}</h2>{term.length >= 2 && <p className="mt-1 text-xs text-muted-foreground">La búsqueda incluye visitas anteriores y citas canceladas o no asistidas.</p>}</div>
      {notice && <p role="status" className="mx-5 mt-4 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
      {actionError && !confirm && <p role="alert" className="mx-5 mt-4 rounded-lg bg-danger-surface p-3 text-sm text-danger">{actionError}</p>}
      {loading ? <p role="status" className="p-8 text-sm text-muted-foreground">Cargando citas de peluquería…</p> : result.error ? <div role="alert" className="space-y-3 p-8"><p className="text-sm text-danger">{result.error}</p><Button variant="outline" onClick={() => setRefresh((value) => value + 1)}>Reintentar</Button></div> : !visible.length ? <div className="space-y-3 p-8"><h3 className="font-semibold">{scoped.length ? "No hay citas en esta etapa" : filtered.length ? view === "active" ? "No hay atenciones pendientes" : "No hay visitas en esta vista" : term.length >= 2 ? "No encontramos citas con esos nombres" : "No hay citas de peluquería para este día"}</h3><p className="text-sm text-muted-foreground">{filtered.length ? "Puedes consultar otras etapas o todas las visitas de esta fecha." : "Puedes elegir otro día o crear una cita de baño o corte."}</p>{filtered.length > 0 && <Button variant="outline" onClick={() => { setStage("all"); setView("all"); }}>Ver todas las visitas</Button>}</div> : <div className="divide-y">{visible.map((visit) => {
        const visitStage = groomingStage(visit, today);
        const expired = ["pending", "confirmed"].includes(visit.status) && arrivalWindowExpired(visit.date, now);
        const priorArrival = visit.status === "arrived" && visitStage === "Por revisar";
        const own = access?.capabilities.administration || !visit.staffId || visit.staffId === access?.staffId;
        const editable = own && !["completed", "cancelled", "no_show"].includes(visit.status);
        const badgeLabel = ["cancelled", "no_show"].includes(visit.status) ? formatStatus(visit.status) : visitStage;
        const secondaryActions = [
          { label: "Cuidados y notas", onSelect: () => { setActionError(null); setNotesVisit(visit); } },
          { label: "Ver cita", onSelect: () => { setPriceEditing(false); setDetailVisit(visit); } },
          ...(access?.capabilities.schedule && editable ? [{ label: visit.staffId ? "Cambiar peluquero" : "Asignar peluquero", disabled: staffLoading || staffError, onSelect: () => setAssignmentVisit(visit) }] : []),
          ...(access?.capabilities.appointmentPrice && editable ? [{ label: visit.finalPrice != null ? "Editar precio" : "Colocar precio", onSelect: () => { setPriceEditing(true); setDetailVisit(visit); } }] : []),
        ];
        return <article key={visit.id} className="flex min-w-0 flex-col gap-3 px-5 py-4 sm:px-6 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-warning-surface text-xl">{getPetEmoji(visit.petType)}</span>
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">{visit.petName}</h3><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${visitStage === "Listas para entrega" || visitStage === "Entregadas" ? "bg-teal-50 text-teal-800" : visitStage === "Por revisar" || groomingIsArchived(visit) ? "bg-slate-100 text-slate-700" : "bg-warning-surface text-warning"}`}>{badgeLabel}</span></div>
              <p className="mt-1 [overflow-wrap:anywhere] text-sm text-muted-foreground">{visit.clientName ?? "Propietario sin nombre"} · {visit.serviceName ?? formatService(visit.serviceType)}</p>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1"><Clock3 className="size-3.5" />{formatColombiaDateTime(visit.date)}</span><span>{visit.staffName ?? "Peluquero sin asignar"}</span></p>
              {visit.groomingNotes ? <><p className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-teal-800"><StickyNote className="size-3.5" />Notas guardadas{visit.groomingNotesUpdatedAt ? ` · ${formatColombiaDateTime(visit.groomingNotesUpdatedAt)}` : ""}</p><p className="mt-1 line-clamp-2 max-w-xl whitespace-pre-wrap [overflow-wrap:anywhere] text-sm text-slate-600">{visit.groomingNotes}</p></> : null}
              {expired && <p className="mt-2 text-xs text-warning">La tolerancia de llegada venció. Revisa la cita en Agenda.</p>}
              {priorArrival && <p className="mt-2 text-xs text-rose-800">Llegada de un día anterior. Revisa su atención antes de continuar.</p>}
              {visit.groomingDeliveredAt && <p className="mt-2 text-xs text-teal-800">Entrega registrada: {formatColombiaDateTime(visit.groomingDeliveredAt)}</p>}
            </div>
          </div>
          <div className="flex w-full shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap xl:w-auto xl:max-w-md [&_button]:min-h-11 [&_a]:min-h-11">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap [&>button]:min-h-11">
            {visit.status === "pending" && !expired && <Button size="sm" disabled={Boolean(busy) || !own} onClick={() => void advance(visit, "confirmed")}>Confirmar cita</Button>}
            {visit.status === "confirmed" && !expired && <Button size="sm" disabled={Boolean(busy) || !own} onClick={() => void advance(visit, "arrived")}>Registrar llegada</Button>}
            {visit.status === "arrived" && !priorArrival && <Button size="sm" disabled={Boolean(busy)} onClick={() => { setActionError(null); setNotesVisit(visit); }}><Scissors className="size-3.5" />Preparar atención</Button>}
            {visit.status === "in_progress" && <Button size="sm" disabled={Boolean(busy) || !own} onClick={() => { setActionError(null); setConfirm({ visit, action: "complete" }); }}>Terminar servicio</Button>}
            {visit.status === "completed" && !visit.groomingDeliveredAt && <Button size="sm" disabled={Boolean(busy) || !own} onClick={() => { setActionError(null); setConfirm({ visit, action: "delivery" }); }}><CheckCheck className="size-3.5" />Registrar entrega</Button>}
            <AppointmentPaymentLink appointment={visit} />
            {(expired || priorArrival) && <Button variant="outline" size="sm" asChild><Link href={agendaHref}>Revisar en Agenda</Link></Button>}
            </div>
            <div className="flex flex-col sm:flex-row sm:justify-end"><GroomingSecondaryActions actions={secondaryActions} disabled={Boolean(busy)} /></div>
          </div>
        </article>;
      })}</div>}
      {!loading && result.hasMore && <p role="status" className="border-t p-4 text-sm text-amber-900">Se muestran hasta 100 citas. Precisa el nombre en la búsqueda para ver las restantes.</p>}
    </section>
    {groomerSelection.dialog}
    {newOpen && access?.capabilities.schedule && <NewAppointmentDialog readAgenda={readAgenda} initialDate={date} serviceCategory="grooming" onClose={() => setNewOpen(false)} onCreated={() => { setNewOpen(false); setRefresh((value) => value + 1); }} />}
    {detailVisit && <AppointmentDetailDialog appointment={detailVisit} startInPriceEdit={priceEditing} onClose={() => setDetailVisit(null)} onUpdated={(updated: TodayAppointment) => { updateVisit({ ...detailVisit, ...updated }); setRefresh((value) => value + 1); }} />}
    {assignmentVisit && <GroomingAssignmentDialog visit={assignmentVisit} staff={staff} tenantId={tenantId} onClose={() => setAssignmentVisit(null)} onSaved={(updated) => { updateVisit(updated); setAssignmentVisit(null); setNotice(`Peluquero de ${updated.petName} actualizado.`); }} />}
    {notesVisit && <GroomingNotesDialog compact key={notesVisit.id} visit={notesVisit} tenantId={tenantId} starting={Boolean(busy)} startError={actionError} onStart={(access?.capabilities.administration || (access?.staffId && (!notesVisit.staffId || notesVisit.staffId === access.staffId))) && notesVisit.status === "arrived" && groomingStage(notesVisit, today) !== "Por revisar" ? () => void advance(notesVisit, "in_progress") : undefined} onClose={() => setNotesVisit(null)} onSaved={(updated) => { updateVisit(updated); setNotice(`Notas de ${updated.petName} guardadas.`); }} />}
    {confirm && <GroomingCloseDialog visit={confirm.visit} singleGroomerName={!staffLoading && !staffError && staff.length === 1 ? staff[0].name : undefined} action={confirm.action} busy={Boolean(busy)} error={actionError} onClose={() => setConfirm(null)} onConfirm={() => void advance(confirm.visit, confirm.action)} onResolve={(field) => { const visit = confirm.visit; setConfirm(null); setActionError(null); if (field === "staff") setAssignmentVisit(visit); else if (field === "price") { setPriceEditing(true); setDetailVisit(visit); } else setNotesVisit(visit); }} />}
  </div>;
}
