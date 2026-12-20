"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarPlus, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DialogDescription, DialogTitle,
} from "@/components/ui/dialog";
import { useDashboardAccess } from "@/components/dashboard/dashboard-access-provider";
import { proxyUrl } from "@/lib/api";
import { formatPetType } from "@/lib/pets";
import { useTenant, tenantQuery } from "@/lib/use-tenant";
import { useToast } from "@/components/ui/toast";
import { ProtectedDialog, useDialogEditGuard } from "@/components/dashboard/protected-dialog";
import { NewOwnerPetsSheet } from "@/components/dashboard/new-owner-pets-sheet";
import { NewPetSheet } from "@/components/dashboard/new-pet-sheet";
import { slotTimeLabel as hourLabel } from "@/lib/slot-time";
import { FormDialogContent, FormDialogHeader, FormDialogBody, FormDialogFooter, FormSection } from "./form-layout";
import { FieldError, FormSubmissionError, useFormFeedback } from "./form-feedback";
import { submissionErrorMessage } from "@/lib/form-feedback";
import { transportLabels } from "@/lib/grooming-transport";
import { createAgendaReader } from "@/lib/dashboard-polling";

type Client = { id: string; name: string | null; phone: string; address?: string | null; neighborhood?: string | null; pets?: Pet[]; matchingPets?: Pet[] };
type Pet = { id: string; name: string; type: string; defaultGroomingTransportMode?: string | null };
type Service = {
  id: string;
  name: string;
  category: string | null;
  bookingCategory?: string | null;
  active: boolean;
  requiresAppointment: boolean;
};

type NewAppointmentProps = {
  initialDate: string;
  onClose: () => void;
  onCreated: () => void;
  serviceCategory?: "grooming" | "veterinary";
  initialClientId?: string;
  initialPetId?: string;
  readAgenda?: ReturnType<typeof createAgendaReader>;
};

function NewAppointmentContent({
  initialDate, onClose, onCreated, serviceCategory, initialClientId, initialPetId, readAgenda,
}: NewAppointmentProps) {
  const tenant = useTenant();
  const { toast } = useToast();
  const feedback = useFormFeedback();
  const [registration, setRegistration] = useState<"owner" | "pet" | null>(null);
  const [query, setQuery] = useState("");
  const [initialQuery, setInitialQuery] = useState("");
  const [matches, setMatches] = useState<Client[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [client, setClient] = useState<Client | null>(null);
  const [pets, setPets] = useState<Pet[]>([]);
  const [petId, setPetId] = useState("");
  const [transportContact, setTransportContact] = useState<{ petId: string; address: string; neighborhood: string } | null>(null);
  const access = useDashboardAccess();
  const [catalog, setCatalog] = useState<Service[]>([]);
  const services = catalog.filter(service => {
    const area = service.bookingCategory ?? service.category;
    return access?.activeModules.includes(area ?? "") && service.active && service.requiresAppointment &&
      (serviceCategory ? area === serviceCategory : ["veterinary", "grooming"].includes(area ?? ""));
  });
  const [localReader] = useState(createAgendaReader);
  const read = readAgenda ?? localReader;
  const ownerRead = useRef<AbortController | null>(null);
  const [serviceId, setServiceId] = useState("");
  const [capacityServiceId, setCapacityServiceId] = useState<string | null>(null);
  const [staffId, setStaffId] = useState("");
  const [professionals, setProfessionals] = useState<{ id: string; name: string; role: string; active: boolean }[]>([]);
  const [staffError, setStaffError] = useState("");
  const [dateKey, setDateKey] = useState(initialDate);
  const [hour, setHour] = useState("");
  const [slotVersion, setSlotVersion] = useState(0);
  const [slotResult, setSlotResult] = useState<{ key: string; slots: number[]; error: string | null; showCapacityHint?: boolean } | null>(null);
  const [loadingClient, setLoadingClient] = useState(Boolean(initialClientId || initialPetId));
  const [loadingServices, setLoadingServices] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groomers = professionals.filter(item => item.active && item.role === 'groomer');
  const capacityEnabled = capacityServiceId === serviceId;
  const singleGroomer = !capacityEnabled && services.find(item => item.id === serviceId)?.category === 'grooming' && groomers.length === 1 && !staffError ? groomers[0] : null;
  const effectiveStaffId = staffId || singleGroomer?.id || '';
  const slotKey = `${tenant ?? ""}:${serviceId}:${effectiveStaffId}:${dateKey}:${slotVersion}`;
  const currentSlots = slotResult?.key === slotKey ? slotResult : null;
  const availableHours = currentSlots?.slots ?? [];
  const showCapacityHint = currentSlots?.showCapacityHint === true;
  const loadingSlots = Boolean(serviceId && dateKey && !currentSlots);
  const grooming = (services.find(service => service.id === serviceId)?.bookingCategory ?? services.find(service => service.id === serviceId)?.category) === "grooming";
  const transportMode = pets.find(pet => pet.id === petId)?.defaultGroomingTransportMode;
  const needsTransportAddress = grooming && ["round_trip", "pickup", "delivery"].includes(transportMode ?? "");
  const contact = transportContact?.petId === petId ? transportContact : { address: client?.address ?? "", neighborhood: client?.neighborhood ?? "" };
  const contactChanged = transportContact?.petId === petId &&
    (transportContact.address !== (client?.address ?? "") || transportContact.neighborhood !== (client?.neighborhood ?? ""));
  const dirty = Boolean(serviceId || hour || dateKey !== initialDate ||
    (petId && petId !== initialPetId) || query !== initialQuery || contactChanged);
  const discard = useDialogEditGuard(dirty, saving);
  useEffect(() => () => ownerRead.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void read(proxyUrl(`/api/dashboard/staff${tenantQuery(tenant)}`), controller.signal, 15_000).then(async res => {
      if (!res.ok) throw new Error("No se pudo cargar el equipo. Consulta los horarios disponibles sin elegir profesional.");
      return res.json();
    }).then(rows => { if (!controller.signal.aborted) { setProfessionals(rows); setStaffError(""); } }).catch(cause => { if (!controller.signal.aborted) setStaffError(cause instanceof Error ? cause.message : "No se pudo cargar el equipo."); });
    return () => controller.abort();
  }, [tenant, read]);

  useEffect(() => {
    if (!initialClientId && !initialPetId) return;
    const controller = new AbortController();
    async function loadInitialSelection() {
      try {
        let ownerId = initialClientId;
        if (!ownerId && initialPetId) {
          const petResponse = await read(proxyUrl(`/api/dashboard/pets/${encodeURIComponent(initialPetId)}${tenantQuery(tenant)}`), controller.signal);
          if (!petResponse.ok) throw new Error("No se pudo cargar el propietario de la mascota.");
          const selectedPet = await petResponse.json() as { owner?: { id?: string } };
          ownerId = selectedPet.owner?.id;
        }
        if (!ownerId) throw new Error("No se pudo identificar al propietario. Búscalo por nombre o teléfono.");
        const response = await read(proxyUrl(`/api/dashboard/clients/${encodeURIComponent(ownerId)}${tenantQuery(tenant)}`), controller.signal);
        if (!response.ok) throw new Error("No se pudo cargar el cliente. Intenta de nuevo con el buscador.");
        const selected = await response.json() as Client & { pets?: Pet[] };
        const ownerPets = selected.pets ?? [];
        if (initialPetId && !ownerPets.some((pet) => pet.id === initialPetId)) throw new Error("La mascota ya no está vinculada a este propietario. Revisa su ficha antes de agendar.");
        if (!controller.signal.aborted) {
          setClient(selected);
          setQuery(selected.name || selected.phone);
          setInitialQuery(selected.name || selected.phone);
          setPets(ownerPets);
          setPetId(initialPetId ?? "");
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudo cargar la selección inicial.");
      } finally { if (!controller.signal.aborted) setLoadingClient(false); }
    }
    void loadInitialSelection();
    return () => controller.abort();
  }, [initialClientId, initialPetId, tenant, read]);

  useEffect(() => {
    const controller = new AbortController();
    void read(proxyUrl(`/api/dashboard/services${tenantQuery(tenant)}`), controller.signal, 15_000)
      .then(async (res) => {
        if (!res.ok) throw new Error("No se pudieron cargar los servicios");
        return res.json() as Promise<Service[]>;
      })
      .then(rows => { if (!controller.signal.aborted) setCatalog(rows); })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron cargar los servicios");
      })
      .finally(() => { if (!controller.signal.aborted) setLoadingServices(false); });
    return () => controller.abort();
  }, [tenant, read]);

  useEffect(() => {
    const term = query.trim();
    if (client || term.length < 2 || registration) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search: term, limit: "8" });
      if (tenant) params.set("tenantId", tenant);
      void read(proxyUrl(`/api/dashboard/clients?${params}`), controller.signal, 15_000)
        .then(async (res) => {
          if (res.status === 429) throw new Error("La búsqueda sigue limitada. Espera un momento y vuelve a intentarlo.");
          if (!res.ok) throw new Error("No se pudieron buscar clientes");
          return res.json() as Promise<Client[]>;
        })
        .then((rows) => { if (!controller.signal.aborted) { setMatches(Array.isArray(rows) ? rows : []); setSearchError(null); } })
        .catch((cause) => {
          if (!controller.signal.aborted) setSearchError(cause instanceof Error ? cause.message : "No se pudieron buscar clientes");
        });
    }, 500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [client, query, tenant, read, registration, searchAttempt]);

  useEffect(() => {
    if (!serviceId || !dateKey) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ serviceId, dateKey, ...(effectiveStaffId ? { staffId: effectiveStaffId } : {}) });
    const tenantSuffix = tenantQuery(tenant).replace("?", "&");
    void read(proxyUrl(`/api/dashboard/appointments/available-slots?${params}${tenantSuffix}`), controller.signal)
      .then(async (res) => {
        const payload = await res.json().catch(() => ({})) as { slots?: number[]; capacityEnabled?: boolean; showCapacityHint?: boolean; error?: string };
        if (!res.ok) throw new Error(payload.error ?? "No se pudieron consultar los horarios");
        return payload;
      })
      .then((payload) => {
        if (!controller.signal.aborted) {
          const slots = Array.isArray(payload.slots) ? payload.slots : [];
          // Con capacidad activa el servidor asigna al profesional al confirmar.
          setCapacityServiceId(payload.capacityEnabled ? serviceId : null);
          setSlotResult({ key: slotKey, slots, error: null, showCapacityHint: payload.showCapacityHint === true });
          setHour(current => current && !slots.includes(Number(current)) ? "" : current);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setSlotResult({
          key: slotKey, slots: [], error: cause instanceof Error ? cause.message : "No se pudieron consultar los horarios",
        });
      });
    return () => controller.abort();
  }, [serviceId, effectiveStaffId, dateKey, tenant, slotVersion, slotKey, read]);

  async function selectClient(selected: Client, selectedPetId?: string) {
    ownerRead.current?.abort();
    const controller = new AbortController();
    ownerRead.current = controller;
    feedback.clearField("appointment-client");
    feedback.clearField("appointment-pet");
    setClient(selected);
    setQuery(selected.name ?? selected.phone);
    setMatches([]);
    setPetId("");
    setPets([]);
    setError(null);
    setSearchError(null);
    setLoadingClient(true);
    try {
      const res = await read(proxyUrl(`/api/dashboard/clients/${encodeURIComponent(selected.id)}${tenantQuery(tenant)}`), controller.signal);
      if (!res.ok) throw new Error("No se pudieron cargar las mascotas del cliente");
      const detail = await res.json() as Client;
      if (controller.signal.aborted) return;
      const ownerPets = detail.pets ?? [];
      setClient(detail);
      setPets(ownerPets);
      if (selectedPetId) {
        if (!ownerPets.some(pet => pet.id === selectedPetId)) throw new Error("La mascota ya no está vinculada a este propietario. Revisa su ficha antes de agendar.");
        setPetId(selectedPetId);
      } else if (ownerPets.length === 1) setPetId(ownerPets[0].id);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron cargar las mascotas");
    } finally {
      if (!controller.signal.aborted) setLoadingClient(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const customErrors: Record<string, string> = {};
    if (!client) customErrors["appointment-client"] = "Busca y selecciona un cliente de los resultados, o regístralo.";
    if (client && !petId) customErrors["appointment-pet"] = "Selecciona la mascota que asistirá.";
    if (needsTransportAddress && !contact.address.trim()) customErrors["appointment-transport-address"] = "Escribe la dirección para la recogida o entrega.";
    if (serviceId && dateKey && !loadingSlots && !currentSlots?.error && availableHours.length > 0 && (!hour || !availableHours.includes(Number(hour)))) customErrors["appointment-hour"] = "Elige uno de los horarios disponibles.";
    if (!feedback.validate(event.currentTarget, { "appointment-service": "Selecciona el servicio.", "appointment-date": "Selecciona la fecha." }, customErrors)) return;
    if (!client || !petId || !serviceId || !dateKey || !hour || !availableHours.includes(Number(hour))) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(proxyUrl(`/api/dashboard/appointments${tenantQuery(tenant)}`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: client.id, petId, serviceId, dateKey, hour: Number(hour), ...(effectiveStaffId ? { staffId: effectiveStaffId } : {}),
          ...(needsTransportAddress ? { transportContact: { address: contact.address.trim(), neighborhood: contact.neighborhood.trim() } } : {}) }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({})) as { error?: string };
        if (res.status === 409) {
          setHour("");
          setSlotVersion((version) => version + 1);
        }
        throw new Error(payload.error ?? "No se pudo crear la cita");
      }
      toast("Cita creada en la agenda.", "success");
      onCreated();
    } catch (cause) {
      feedback.setSubmitError(submissionErrorMessage(cause, "No se pudo crear la cita."));
    } finally {
      setSaving(false);
    }
  }

  const fieldClass = "min-h-11 min-w-0 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
      <FormDialogContent className="max-h-[calc(100dvh-2rem)] max-w-3xl gap-0">
        <FormDialogHeader className="py-4 sm:py-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-teal-700"><CalendarPlus className="h-5 w-5" /></span>
            <div className="min-w-0">
              <DialogTitle className="text-lg sm:text-xl">Nueva cita</DialogTitle>
              <DialogDescription>Elige la mascota, el servicio y un horario disponible.</DialogDescription>
            </div>
          </div>
        </FormDialogHeader>
        <form onSubmit={submit} noValidate aria-busy={saving} className="flex min-h-0 flex-1 flex-col">
          <FormDialogBody className="space-y-4 py-4 sm:py-5 [&_input]:min-h-11 [&_button]:min-h-11 [&_button]:whitespace-normal">
            <FormSubmissionError message={feedback.submitError} />
          <fieldset disabled={saving} className="min-w-0 space-y-5 [&>fieldset+fieldset]:border-t">
            <FormSection title="Cliente y mascota" className="space-y-0 rounded-none border-0 p-0 [&_legend]:mb-3 [&_legend]:px-0">
            <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor="appointment-client" className="text-sm font-semibold">Propietario o mascota</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                <Input id="appointment-client" value={query} autoComplete="off" disabled={loadingClient || saving} placeholder="Busca propietario, mascota o teléfono" {...feedback.fieldProps("appointment-client")}
                  onChange={(event) => { feedback.clearField("appointment-client"); setQuery(event.target.value); setClient(null); setPetId(""); setPets([]); setMatches([]); setSearchError(null); }} className="min-w-0 pl-9" />
              </div>
              <FieldError id="appointment-client" message={feedback.errors["appointment-client"]} />
              {!client && searchError && <div className="space-y-1.5">
                <p role="status" className="text-sm text-muted-foreground">{searchError}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => {
                  setSearchError(null);
                  setSearchAttempt(value => value + 1);
                }}>Reintentar búsqueda</Button>
              </div>}
              {!client && matches.length > 0 && (
                <div className="max-h-60 overflow-y-auto overscroll-contain rounded-lg border bg-background" aria-label="Resultados de propietarios y mascotas">
                  {matches.map((match) => (
                    <div key={match.id} className="border-b last:border-b-0">
                    <button type="button" onClick={() => void selectClient(match)}
                      className="flex min-w-0 w-full flex-col px-3 py-2 text-left text-sm [overflow-wrap:anywhere] hover:bg-muted focus-visible:bg-muted">
                      <span className="font-semibold">{match.name ?? "Sin nombre"}</span>
                      <span className="text-xs text-muted-foreground">{match.phone}</span>
                    </button>
                    <div className="flex flex-wrap gap-1 px-3 pb-2">
                      {(match.matchingPets?.length ? match.matchingPets : match.pets ?? []).map(pet => (
                        <button key={pet.id} type="button" aria-label={`Seleccionar ${pet.name} de ${match.name ?? match.phone}`}
                          onClick={() => void selectClient(match, pet.id)}
                          className="min-w-0 rounded-md border px-2 py-1 text-left text-sm [overflow-wrap:anywhere] hover:bg-muted focus-visible:bg-muted">
                          {pet.name} · {formatPetType(pet.type)}
                        </button>
                      ))}
                    </div>
                    </div>
                  ))}
                </div>
              )}
              {access?.capabilities.contacts ? <Button type="button" size="sm" variant="outline" onClick={() => setRegistration("owner")}>Nuevo cliente y mascota</Button> : <p className="text-xs text-muted-foreground">Solicita el registro al administrador si faltan el cliente o la mascota.</p>}
            </div>
            <div className="min-w-0 space-y-1.5">
              <label htmlFor="appointment-pet" className="text-sm font-semibold">Mascota</label>
              <select id="appointment-pet" className={fieldClass} value={petId} {...feedback.fieldProps("appointment-pet")} onChange={(event) => { feedback.clearField("appointment-pet"); setPetId(event.target.value); }} disabled={!client || loadingClient} required>
                <option value="">{loadingClient ? "Cargando mascotas…" : "Selecciona una mascota"}</option>
                {pets.map((pet) => <option key={pet.id} value={pet.id}>{pet.name} · {formatPetType(pet.type)}</option>)}
              </select>
              <FieldError id="appointment-pet" message={feedback.errors["appointment-pet"]} />
              {client && access?.capabilities.contacts && <Button type="button" size="sm" variant="outline" disabled={loadingClient} onClick={() => setRegistration("pet")}>Agregar mascota</Button>}
              {client && !loadingClient && pets.length === 0 && <p className="text-xs text-amber-700">Este cliente todavía no tiene mascotas registradas.</p>}
            </div>
            </div>
            </FormSection>
            <FormSection title="Servicio y profesional" className="space-y-0 rounded-none border-0 p-0 [&_legend]:mb-3 [&_legend]:px-0">
            <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor="appointment-service" className="text-sm font-semibold">Servicio</label>
              <select id="appointment-service" className={fieldClass} value={serviceId} {...feedback.fieldProps("appointment-service")} onChange={(event) => { feedback.clearField("appointment-service"); feedback.clearField("appointment-hour"); setServiceId(event.target.value); setStaffId(""); setHour(""); }} disabled={loadingServices} required>
                <option value="">{loadingServices ? "Cargando servicios…" : "Selecciona un servicio"}</option>
                {services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
              </select>
              <FieldError id="appointment-service" message={feedback.errors["appointment-service"]} />
              {!loadingServices && services.length === 0 && <p className="text-xs text-amber-700">No hay servicios con cita activos.</p>}
            </div>
            {singleGroomer ? <div className="min-w-0 rounded-lg bg-accent/50 p-3 text-sm [overflow-wrap:anywhere]"><p className="font-semibold">Peluquero responsable: {singleGroomer.name}</p><p className="mt-1 text-xs text-muted-foreground">Asignación automática. Se muestran sus horarios disponibles.</p></div> : <div className="min-w-0 space-y-1.5">
              <label htmlFor="appointment-professional" className="text-sm font-semibold">Profesional <span className="font-normal text-muted-foreground">(opcional)</span></label>
              <select id="appointment-professional" value={staffId} className={fieldClass} disabled={!serviceId} onChange={event => { setStaffId(event.target.value); setHour(""); }}>
                <option value="">{capacityEnabled ? "Asignar automáticamente" : "Sin asignar · revisar después"}</option>
                {professionals.filter(s => s.active && [grooming ? "groomer" : "vet", "admin"].includes(s.role)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">{capacityEnabled && !staffId
                ? "Al reservar se asignará un profesional habilitado con tiempo para toda la atención."
                : "Los horarios se ajustan al profesional elegido."}</p>
              {staffError && <p className="text-xs text-warning">{staffError}</p>}
            </div>}
            </div>
            </FormSection>
            <FormSection title="Fecha y hora" className="space-y-0 rounded-none border-0 p-0 [&_legend]:mb-3 [&_legend]:px-0">
            {grooming && <p className="mb-3 text-sm text-muted-foreground">La cita usará la modalidad de llegada y la tarifa habituales de la mascota.</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <label htmlFor="appointment-date" className="text-sm font-semibold">Fecha</label>
                <Input id="appointment-date" type="date" value={dateKey} {...feedback.fieldProps("appointment-date")} onChange={(event) => { feedback.clearField("appointment-date"); feedback.clearField("appointment-hour"); setDateKey(event.target.value); setHour(""); }} required />
                <FieldError id="appointment-date" message={feedback.errors["appointment-date"]} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <label htmlFor="appointment-hour" className="text-sm font-semibold">Hora de Colombia</label>
                <select id="appointment-hour" className={fieldClass} value={hour} {...feedback.fieldProps("appointment-hour", showCapacityHint)} onChange={(event) => { feedback.clearField("appointment-hour"); setHour(event.target.value); }} disabled={!serviceId || loadingSlots || Boolean(currentSlots?.error) || availableHours.length === 0} required>
                  <option value="">{loadingSlots ? "Consultando horarios…" : "Selecciona una hora"}</option>
                  {availableHours.map((value) => <option key={value} value={value}>{hourLabel(value)}</option>)}
                </select>
                <FieldError id="appointment-hour" message={feedback.errors["appointment-hour"]} />
              </div>
            </div>
            <div aria-live="polite" className="text-xs text-muted-foreground">
              {currentSlots?.error ? <span className="text-red-700">{currentSlots.error} <button type="button" className="font-semibold underline" onClick={() => setSlotVersion((version) => version + 1)}>Reintentar</button></span>
                : showCapacityHint ? (
                  <p id="appointment-hour-hint">
                    {availableHours.length === 0
                      ? "No hay horarios disponibles para esta atención. Prueba otro profesional o fecha."
                      : "Solo se muestran las horas con cupo para toda la atención. Si falta la que buscas, elige otra hora o cambia el profesional o la fecha."}
                  </p>
                ) : serviceId && dateKey && !loadingSlots && availableHours.length === 0 ? "No hay turnos disponibles ese día. Prueba otra fecha."
                  : "Disponibilidad según el área o el horario habitual. Si eliges una hora pasada de hoy, se registra como llegada."}
            </div>
            {showCapacityHint && availableHours.length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">Si eliges una hora pasada de hoy, se registra como llegada.</p>
            )}
            </FormSection>
            {needsTransportAddress && <FormSection title="Dirección del domicilio" className="space-y-3 rounded-none border-0 p-0 [&_legend]:mb-3 [&_legend]:px-0">
              <p className="text-sm text-muted-foreground">{transportLabels[transportMode!]} · Confirma la dirección para esta cita.</p>
              <div className="space-y-1.5">
                <label htmlFor="appointment-transport-address" className="text-sm font-semibold">Dirección de recogida o entrega (obligatoria)</label>
                <Input id="appointment-transport-address" name="transportAddress" autoComplete="street-address" maxLength={500} required value={contact.address}
                  {...feedback.fieldProps("appointment-transport-address")}
                  onChange={event => { feedback.clearField("appointment-transport-address"); setTransportContact({ petId, address: event.target.value, neighborhood: contact.neighborhood }); }} />
                <FieldError id="appointment-transport-address" message={feedback.errors["appointment-transport-address"]} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="appointment-transport-neighborhood" className="text-sm font-semibold">Barrio (opcional)</label>
                <Input id="appointment-transport-neighborhood" name="transportNeighborhood" maxLength={200} value={contact.neighborhood}
                  {...feedback.fieldProps("appointment-transport-neighborhood")}
                  onChange={event => { feedback.clearField("appointment-transport-neighborhood"); setTransportContact({ petId, address: contact.address, neighborhood: event.target.value }); }} />
                <FieldError id="appointment-transport-neighborhood" message={feedback.errors["appointment-transport-neighborhood"]} />
              </div>
            </FormSection>}
            {error && <p role="alert" className="rounded-lg border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}
          </fieldset>
          </FormDialogBody>
          <FormDialogFooter className="bg-muted/30 py-3 sm:py-4">
            <Button type="button" variant="outline" onClick={() => discard(onClose)} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || loadingClient || loadingServices || loadingSlots || Boolean(currentSlots?.error) || Boolean(serviceId && dateKey && currentSlots && availableHours.length === 0)}>
              {saving ? "Guardando…" : "Crear cita"}
            </Button>
          </FormDialogFooter>
        </form>
        {registration === "owner" && <NewOwnerPetsSheet open onOpenChange={open => { if (!open) { setRegistration(null); setSlotVersion(value => value + 1); } }} onCreated={created => { setClient(created.owner); setQuery(created.owner.name ?? created.owner.phone); setPets(created.pets); setPetId(created.pets[0]?.id ?? ""); setMatches([]); setError(null); }} onSelectExisting={owner => void selectClient(owner)} />}
        {registration === "pet" && client && <NewPetSheet open lockOwner defaultOwnerPhone={client.phone} defaultOwnerName={client.name ?? ""} onOpenChange={open => { if (!open) { setRegistration(null); setSlotVersion(value => value + 1); } }} onCreated={pet => { if (pet.userId && pet.userId !== client.id) { setError("La mascota no pertenece al cliente seleccionado. Revisa su ficha."); return; } setPets(rows => [...rows.filter(row => row.id !== pet.id), pet]); setPetId(pet.id); setError(null); }} />}
      </FormDialogContent>
  );
}

export function NewAppointmentDialog(props: NewAppointmentProps) {
  const tenant = useTenant();
  return <ProtectedDialog open onOpenChange={(open) => { if (!open) props.onClose(); }}>
    <NewAppointmentContent key={tenant ?? "default"} {...props} />
  </ProtectedDialog>;
}
