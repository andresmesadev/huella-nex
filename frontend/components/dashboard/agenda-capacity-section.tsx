"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Save, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { proxyUrl } from "@/lib/api";
import { tenantQuery, useTenant } from "@/lib/use-tenant";
import { capacitySummary, capacityPayload, readCapacityDraft, type CapacityDraft } from "@/lib/agenda-capacity";

type Props = {
  disabled: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSavingChange: (busy: boolean) => void;
  onStatus?: (summary: string) => void;
};

function Quantity({ label, value, max = 100, onChange }: {
  label: string; value: string; max?: number; onChange: (value: string) => void;
}) {
  const [touched, setTouched] = useState(false);
  const invalid = touched && (!Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > max);
  return <label className="flex min-w-0 flex-col justify-between gap-1 text-sm font-medium [overflow-wrap:anywhere]">
    {label}
    <Input type="number" inputMode="numeric" required min={1} max={max} step={1} value={value}
      aria-invalid={invalid} onInvalid={() => setTouched(true)}
      onBlur={() => setTouched(true)} onChange={event => onChange(event.target.value)} />
    {invalid && <span className="text-sm text-danger">Escribe un número entero de 1 a {max}.</span>}
  </label>;
}

export function AgendaCapacitySection({ disabled, onDirtyChange, onSavingChange, onStatus }: Props) {
  const tenant = useTenant();
  const url = proxyUrl("/api/dashboard/agenda-capacity" + tenantQuery(tenant));
  const [saved, setSaved] = useState<CapacityDraft | null>(null);
  const [draft, setDraft] = useState<CapacityDraft | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const pending = useRef(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const busy = disabled || saving;
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { onSavingChange(saving); }, [saving, onSavingChange]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal }).then(readCapacityDraft).then(rows => {
      if (!controller.signal.aborted) { setSaved(rows); setDraft(rows); onStatus?.(capacitySummary(rows)); }
    }).catch(cause => {
      if (!controller.signal.aborted) {
        setError(cause.message || "No se pudo cargar la capacidad.");
        onStatus?.("Capacidad sin verificar");
      }
    });
    return () => controller.abort();
  }, [url, revision, onStatus]);

  function edit(row: CapacityDraft[number], patch: Partial<CapacityDraft[number]>) {
    setNotice("");
    setError("");
    setDraft(rows => rows?.map(current => current.area.key === row.area.key ? { ...current, ...patch } : current) ?? null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || pending.current || !dirty || !draft) return;
    pending.current = true;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const confirmed = await readCapacityDraft(await fetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(capacityPayload(draft)),
      }));
      setSaved(confirmed);
      setDraft(confirmed);
      onStatus?.(capacitySummary(confirmed));
      setNotice("Capacidad de agenda guardada.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo confirmar el cambio. Revisa la capacidad guardada.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  if (!draft) return <div className="rounded-2xl border bg-card p-5 text-sm">
    {error ? <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="alert" className="text-danger">{error}</p>
      <Button type="button" variant="outline" onClick={() => { setError(""); setRevision(value => value + 1); }}>Reintentar</Button>
    </div> : <p role="status">Consultando capacidad de agenda…</p>}
  </div>;
  if (!draft.length) return null;
  return <form aria-labelledby="capacity-heading" onSubmit={save} className="overflow-hidden rounded-2xl border border-border bg-card">
    <header className="flex items-start gap-3 border-b p-5 sm:p-7">
      <div className="rounded-xl bg-teal-50 p-3 text-primary"><Users aria-hidden="true" className="size-5" /></div>
      <div>
        <h2 id="capacity-heading" className="text-xl font-bold">Capacidad de agenda</h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">Elige cuántas citas pueden coincidir durante la atención. Cada área conserva su forma de reservar hasta que actives y guardes sus límites.</p>
      </div>
    </header>
    <div className="space-y-4 p-5 sm:p-7">
      {draft.map(row => <fieldset key={row.area.key} disabled={busy} className="min-w-0 rounded-xl border px-4 pb-3">
        <legend className="px-1 font-semibold">{row.area.label}</legend>
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
          <input type="checkbox" checked={row.enabled} className="size-4 shrink-0 accent-teal-700"
            onChange={event => edit(row, { enabled: event.target.checked })} />
          Aplicar límites de {row.area.label.toLocaleLowerCase("es")}
        </label>
        {row.enabled ? <div className="space-y-4 border-t pb-2 pt-4">
          <p className="text-sm text-muted-foreground">Cada cita ocupa un cupo del área y del profesional durante todo el servicio. La agenda asigna automáticamente a {row.area.key === "grooming" ? "un peluquero" : "un veterinario"} disponible y habilitado. Si atiende alguien con perfil de administrador, selecciónalo al reservar.</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Quantity label="Máximo de citas simultáneas del área" value={row.limit} onChange={limit => edit(row, { limit })} />
            <Quantity label="Minutos si no se indica servicio" value={row.defaultMinutes} max={1440} onChange={defaultMinutes => edit(row, { defaultMinutes })} />
            <label className="flex min-w-0 flex-col justify-between gap-1 text-sm font-medium">
              Última recepción (opcional)
              <Input type="time" step={60} value={row.lastStart} aria-describedby={row.area.key + "-reception"}
                onChange={event => edit(row, { lastStart: event.target.value })} />
            </label>
          </div>
          <p id={row.area.key + "-reception"} className="text-sm text-muted-foreground">La última recepción limita el inicio dentro del horario del área. Si la dejas vacía, se usa el horario configurado. El turno del profesional debe cubrir toda la atención.</p>
          <fieldset className="min-w-0 space-y-3 border-t pt-3">
            <legend className="pr-2 text-sm font-semibold">Citas simultáneas por profesional</legend>
            <p className="text-sm text-muted-foreground">Cada integrante empieza con un cupo. Se respetan los servicios habilitados y las ausencias.</p>
            {row.staff.length ? <div className="grid gap-4 sm:grid-cols-3">
              {row.staff.map(person => <Quantity key={person.id} label={person.name} value={person.limit}
                onChange={limit => edit(row, { staff: row.staff.map(item => item.id === person.id ? { ...item, limit } : item) })} />)}
            </div> : <p className="text-sm text-amber-800">Sin profesionales disponibles no se podrán reservar citas. Revisa Equipo y accesos.</p>}
          </fieldset>
        </div> : <p className="text-sm text-muted-foreground">{saved?.find(item => item.area.key === row.area.key)?.enabled
          ? "Para desactivar los límites debes resolver antes las citas activas que los usan."
          : "Se conserva la agenda compartida del área."}</p>}
      </fieldset>)}
    </div>
    <footer className="space-y-3 border-t bg-muted/20 p-5 sm:px-7">
      {error && <p role="alert" className="rounded-lg border border-danger-border bg-danger-surface p-3 text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-muted-foreground">{saving ? "Guardando capacidad…" : dirty ? "Hay cambios de capacidad sin guardar." : notice}</p>
        <div className="flex flex-wrap gap-2">
          {dirty && <Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(saved); setError(""); setNotice(""); }}>Deshacer capacidad</Button>}
          <Button type="submit" disabled={busy || !dirty}><Save aria-hidden="true" />Guardar capacidad</Button>
        </div>
      </div>
    </footer>
  </form>;
}
