"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { proxyUrl } from "@/lib/api";
import { tenantQuery, useTenant } from "@/lib/use-tenant";
import { transportLabels, transportPayload, type TransportDraft } from "@/lib/grooming-transport";
import { type TodayAppointment } from "@/lib/appointments";
import { GroomingTransportFields } from "./grooming-transport-fields";
import { useDashboardAccess } from "./dashboard-access-provider";
import { formatCOP } from "@/lib/transactions";

export function GroomingTransportEditor({ appointment, onUpdated, readOnly = false, onEditStateChange }: { appointment: TodayAppointment; onUpdated: (value: TodayAppointment) => void; readOnly?: boolean; onEditStateChange?: (state: { dirty: boolean; saving: boolean }) => void }) {
  const tenant = useTenant(); const access = useDashboardAccess();
  const current = appointment.transport;
  const [editing, setEditing] = useState(false); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const initial: TransportDraft = { mode: current?.mode ?? "none", zoneId: current?.zoneId ?? "", address: current?.address ?? appointment.clientAddress ?? "", neighborhood: current?.mode && current.mode !== 'none' ? current.neighborhood ?? "" : appointment.clientNeighborhood ?? "", amount: !access?.capabilities.appointmentPrice || current?.price == null ? "" : String(current.price), confirmed: Boolean(access?.capabilities.appointmentPrice && current?.price != null && !current.pending), sharedWithId: current?.sharedWithId ?? "", scope: current?.scope ?? "" };
  const [value, setValue] = useState<TransportDraft>(initial);
  const dirty = editing && JSON.stringify(value) !== JSON.stringify(initial);
  useEffect(() => { onEditStateChange?.({ dirty, saving }); }, [dirty, saving, onEditStateChange]);
  useEffect(() => () => onEditStateChange?.({ dirty: false, saving: false }), [onEditStateChange]);
  const own = access?.role !== "groomer" || appointment.staffId === access.staffId;
  const canEdit = !readOnly && own && !["completed", "cancelled", "no_show"].includes(appointment.status) && (access?.capabilities.schedule || access?.capabilities.appointmentPrice);
  const pendingPrice = value.mode !== "none" && value.mode !== "shared" && !value.amount.trim();
  async function save() {
    if (saving) return; setSaving(true); setError("");
    try {
      const response = await fetch(proxyUrl(`/api/dashboard/appointments/${appointment.id}/transport${tenantQuery(tenant)}`), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(transportPayload(value)) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error ?? "No se pudo guardar el domicilio.");
      if (body.id !== appointment.id || !body.transport) throw new Error("No se pudo confirmar el guardado. Actualiza la cita antes de volver a guardar.");
      setEditing(false); onUpdated(body);
      if (appointment.petId) window.dispatchEvent(new CustomEvent('pet-grooming-updated', { detail: { petId: appointment.petId } }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo guardar el domicilio."); }
    finally { setSaving(false); }
  }
  return <section aria-label="Domicilio de peluquería" className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-white p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Domicilio de peluquería</h3>{canEdit && !editing && <Button type="button" variant="outline" className="min-h-11" onClick={() => { setValue(initial); setEditing(true); }}>Configurar domicilio</Button>}</div>
    {editing && <p className="text-xs text-muted-foreground">Guardar también actualiza la llegada habitual y el valor del domicilio en el expediente de esta mascota. Un traslado compartido corresponde solo a esta visita.</p>}
    {editing ? <><GroomingTransportFields value={value} onChange={setValue} petId={appointment.petId ?? ""} appointmentId={appointment.id} serviceId={appointment.serviceId} date={appointment.date} disabled={saving} /><div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><Button key={pendingPrice ? "pending" : "priced"} type="button" className="min-h-11 whitespace-normal" onClick={() => void save()} disabled={saving || !value.mode || (value.mode === "shared" ? !value.sharedWithId : value.mode !== "none" && !value.address.trim())}>{saving ? "Guardando…" : pendingPrice ? "Guardar con precio pendiente" : "Guardar domicilio"}</Button><Button type="button" className="min-h-11" variant="outline" disabled={saving} onClick={() => { setValue(initial); setEditing(false); setError(""); }}>Cancelar</Button></div></> : <>
      <p className="rounded-lg bg-muted/60 px-3 py-2.5 text-sm font-medium">{transportLabels[current?.mode ?? "none"]}</p>
      <dl className="space-y-3"><div><dt className="text-xs text-muted-foreground">Dirección</dt><dd className="mt-1 break-words text-sm">{current?.address || appointment.clientAddress || "Sin dirección registrada en el cliente"}</dd></div>
      {current && current.mode !== "none" && <div><dt className="text-xs text-muted-foreground">Barrio</dt><dd className="mt-1 break-words text-sm">{current.neighborhood || "Sin barrio registrado"}</dd></div>}</dl>
      {current && current.mode !== "none" && <p className="mt-auto border-t pt-3 text-sm font-semibold text-primary">{current.pending ? "Valor del domicilio por confirmar" : current.mode === "shared" ? "Domicilio cobrado en otra cita" : current.price == null ? "Valor reservado" : `Valor del domicilio: ${formatCOP(current.price)}`}</p>}
    </>}{error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}
