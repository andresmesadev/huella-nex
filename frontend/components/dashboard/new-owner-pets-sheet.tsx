"use client";

import { NATIVE_SELECT_CLASS } from "@/components/ui/native-select";
import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Users } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { useDashboardAccess } from "@/components/dashboard/dashboard-access-provider";
import { ProtectedDialog, useDialogEditGuard } from "@/components/dashboard/protected-dialog";
import { proxyUrl } from "@/lib/api";
import { PetSpeciesSelect } from "@/components/dashboard/pet-species-select";
import { useTenant, tenantQuery } from "@/lib/use-tenant";
import { FieldError, FormSubmissionError, useFormFeedback } from "@/components/dashboard/form-feedback";
import { submissionErrorMessage } from "@/lib/form-feedback";
import { FormDialogContent, FormDialogHeader, FormDialogBody, FormDialogFooter, FormSection } from "./form-layout";

type PetDraft = {
  uid: number;
  name: string;
  type: string;
  breed: string;
  gender: string;
  weight: string;
  notes: string;
  groomingPrice: string;
  groomingTransportPrice: string;
};

export type CreatedOwnerPets = { owner: { id: string; name: string | null; phone: string }; pets: { id: string; name: string; type: string }[] };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (created: CreatedOwnerPets) => void;
  onSelectExisting: (owner: CreatedOwnerPets["owner"]) => void;
};

let uidCounter = 1;

function emptyPet(): PetDraft {
  return { uid: uidCounter++, name: "", type: "dog", breed: "", gender: "", weight: "", notes: "", groomingPrice: "", groomingTransportPrice: "" };
}

// Estilo común de selects nativos (components/ui/native-select).
const SELECT_CLASS = NATIVE_SELECT_CLASS;

const TEXTAREA_CLASS =
  "w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-none disabled:cursor-not-allowed disabled:opacity-50";

function NewOwnerPetsContent({ onOpenChange, onCreated, onSelectExisting }: Props) {
  const { toast } = useToast();
  const tenant = useTenant();
  const access = useDashboardAccess();

  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneAlt, setPhoneAlt] = useState("");
  const [address, setAddress] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [notes, setNotes] = useState("");
  const [pets, setPets] = useState<PetDraft[]>(() => [emptyPet()]);
  const [saving, setSaving] = useState(false);
  const [existingOwner, setExistingOwner] = useState<CreatedOwnerPets["owner"] | null>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const feedback = useFormFeedback();
  const dirty = Boolean(ownerName || phone || phoneAlt || address || neighborhood || notes || pets.some(pet => pet.name || pet.breed || pet.gender || pet.weight || pet.notes || pet.groomingPrice || pet.groomingTransportPrice || pet.type !== "dog"));
  const discard = useDialogEditGuard(dirty, saving);
  useEffect(() => {
    if (existingOwner) phoneInput.current?.focus();
  }, [existingOwner]);

  function reset() {
    setOwnerName("");
    setPhone("");
    setPhoneAlt("");
    setAddress("");
    setNeighborhood("");
    setNotes("");
    setPets([emptyPet()]);
  }

  function addPet() { setPets((prev) => [...prev, emptyPet()]); }
  function removePet(uid: number) { setPets((prev) => prev.filter((p) => p.uid !== uid)); }
  function updatePet(uid: number, field: keyof Omit<PetDraft, "uid">, value: string) {
    feedback.clearField(`pet-${field}-${uid}`);
    setPets((prev) => prev.map((p) => (p.uid === uid ? { ...p, [field]: value } : p)));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || existingOwner || !feedback.validate(e.currentTarget as HTMLFormElement, {
      "op-name": "El nombre del propietario es requerido.", "op-phone": "El teléfono es requerido.",
      ...Object.fromEntries(pets.map((pet, index) => [`pet-name-${pet.uid}`, `Mascota ${index + 1}: el nombre es requerido.`])),
    })) return;

    setSaving(true);
    try {
      const res = await fetch(
        proxyUrl(`/api/dashboard/clients/with-pets${tenantQuery(tenant)}`),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: ownerName, phone,
            phoneAlt: phoneAlt || null,
            address, neighborhood, notes: access?.capabilities.administration ? notes : undefined,
            pets: pets.map(({ name, type, breed, gender, weight, notes: petNotes, groomingPrice, groomingTransportPrice }) => ({
              name, type,
              breed: breed || null,
              gender: gender || null,
              weight: access?.capabilities.administration && weight ? parseFloat(weight) : null,
              notes: access?.capabilities.administration ? petNotes || null : null,
              operationalAlerts: access?.capabilities.administration ? undefined : petNotes || null,
              defaultGroomingPrice: access?.capabilities.administration ? groomingPrice.trim() ? Number(groomingPrice) : null : undefined,
              defaultGroomingTransportPrice: access?.capabilities.administration ? groomingTransportPrice.trim() ? Number(groomingTransportPrice) : null : undefined,
            })),
          }),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as {
          error?: string; code?: string; existingOwner?: CreatedOwnerPets["owner"];
        };
        if (res.status === 409 && data.code === "OWNER_PHONE_CONFLICT" && data.existingOwner?.id) {
          setExistingOwner(data.existingOwner);
          return;
        }
        throw new Error(data.error ?? "No se pudo crear el propietario");
      }
      const created = await res.json() as CreatedOwnerPets;
      toast("Propietario y mascota(s) creados.", "success");
      reset();
      onOpenChange(false);
      onCreated(created);
      window.dispatchEvent(new CustomEvent("pets:refresh"));
    } catch (err) {
      feedback.setSubmitError(submissionErrorMessage(err, "No se pudo crear el propietario y sus mascotas."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <FormDialogContent className="max-h-[calc(100dvh-2rem)] max-w-3xl gap-0">
        <FormDialogHeader className="py-4 sm:py-5">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-50">
              <Users className="h-4 w-4 text-sky-700" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-lg [overflow-wrap:anywhere] sm:text-xl">Nuevo propietario y mascotas</DialogTitle>
              <DialogDescription>
                Completa el contacto y agrega una o varias mascotas.
              </DialogDescription>
            </div>
          </div>
        </FormDialogHeader>

        <form id="new-owner-pets-form" className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit} noValidate aria-busy={saving}>
          {/* Scroll interno para contenido largo */}
          <FormDialogBody className="py-4 sm:py-5 [&_button]:min-h-11 [&_button]:whitespace-normal [&_input]:min-h-11 [&_input]:min-w-0 [&_select]:min-h-11 [&_select]:min-w-0 [&_p]:[overflow-wrap:anywhere]">
            <div className="space-y-5">
              <FormSubmissionError message={feedback.submitError} />
              {/* ── Propietario ── */}
              <FormSection title="Contacto del propietario" className="rounded-none border-0 p-0 [&_legend]:mb-3 [&_legend]:px-0">
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="op-name" className="text-sm font-semibold">Nombre *</label>
                  <Input id="op-name" value={ownerName} onChange={(e) => { setOwnerName(e.target.value); feedback.clearField("op-name"); }} placeholder="Nombre completo" autoFocus disabled={saving} aria-required="true" aria-invalid={Boolean(feedback.errors["op-name"])} aria-describedby={feedback.errors["op-name"] ? "op-name-error" : undefined} />
                  <FieldError id="op-name" message={feedback.errors["op-name"]} />
                </div>
                  <div className="space-y-1.5">
                    <label htmlFor="op-phone" className="text-sm font-semibold">Teléfono *</label>
                    <Input ref={phoneInput} id="op-phone" value={phone} onChange={(e) => { setPhone(e.target.value); setExistingOwner(null); feedback.clearField("op-phone"); }} placeholder="573001234567" inputMode="tel" disabled={saving} aria-required="true" aria-invalid={Boolean(feedback.errors["op-phone"] || existingOwner)} aria-describedby={existingOwner ? "op-phone-conflict" : feedback.errors["op-phone"] ? "op-phone-error" : undefined} />
                    <FieldError id="op-phone" message={feedback.errors["op-phone"]} />
                    {existingOwner && <div className="space-y-2 rounded-lg border p-3">
                      <p id="op-phone-conflict" role="alert" className="text-sm">
                        Este teléfono ya pertenece a {existingOwner.name || "un cliente registrado"}. Puedes seleccionarlo o corregir el número. Las mascotas de este formulario siguen sin guardarse.
                      </p>
                      <Button type="button" variant="outline" disabled={saving} onClick={() => {
                        onOpenChange(false);
                        onSelectExisting(existingOwner);
                      }}>Seleccionar cliente existente</Button>
                    </div>}
                  </div>
                </div>
                <div className="grid min-w-0 gap-3 sm:grid-cols-3">
                  <div className="min-w-0 space-y-2"><label htmlFor="op-phone-alt" className="text-sm font-semibold">Otros teléfonos (opcional)</label><Input id="op-phone-alt" value={phoneAlt} onChange={e => setPhoneAlt(e.target.value)} placeholder="Separa los números con /" inputMode="tel" disabled={saving} /></div>
                  <div className="min-w-0 space-y-2"><label htmlFor="op-address" className="text-sm font-semibold">Dirección (opcional)</label><Input id="op-address" autoComplete="street-address" value={address} onChange={e => setAddress(e.target.value)} disabled={saving} /></div>
                  <div className="min-w-0 space-y-2"><label htmlFor="op-neighborhood" className="text-sm font-semibold">Barrio (opcional)</label><Input id="op-neighborhood" maxLength={200} value={neighborhood} onChange={e => setNeighborhood(e.target.value)} placeholder="Ej. Robledo Miramar" disabled={saving} /></div>

                </div>
                {access?.capabilities.administration && <details><summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Notas del propietario (opcional)</summary><textarea id="op-notes" aria-label="Notas del propietario (opcional)" rows={2} value={notes} onChange={e => setNotes(e.target.value)} disabled={saving} className={TEXTAREA_CLASS} /></details>}
              </FormSection>

              {/* ── Mascotas ── */}
              <section className="space-y-4 border-t pt-4" aria-label="Mascotas del propietario"><h3 className="text-base font-semibold">Mascotas ({pets.length})</h3>
                {pets.map((pet, index) => (
                  <section key={pet.uid} aria-label={`Mascota ${index + 1}`} className="min-w-0 space-y-3 rounded-xl border p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold">Mascota {index + 1}</span>
                      {pets.length > 1 && (
                        <button type="button" aria-label={`Quitar mascota ${index + 1}`} onClick={() => removePet(pet.uid)} disabled={saving} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor={`pet-name-${pet.uid}`} className="text-sm font-semibold">Nombre *</label>
                      <Input id={`pet-name-${pet.uid}`} value={pet.name} onChange={(e) => updatePet(pet.uid, "name", e.target.value)} placeholder="ej. Max" disabled={saving} aria-required="true" aria-invalid={Boolean(feedback.errors[`pet-name-${pet.uid}`])} aria-describedby={feedback.errors[`pet-name-${pet.uid}`] ? `pet-name-${pet.uid}-error` : undefined} />
                      <FieldError id={`pet-name-${pet.uid}`} message={feedback.errors[`pet-name-${pet.uid}`]} />
                    </div>

                      <PetSpeciesSelect id={`pet-type-${pet.uid}`} value={pet.type} onChange={(value) => updatePet(pet.uid, "type", value)} disabled={saving} />
                    </div>

                    <div className="grid min-w-0 items-end gap-3 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <label htmlFor={`pet-breed-${pet.uid}`} className="text-sm font-semibold">Raza (opcional)</label>
                        <Input id={`pet-breed-${pet.uid}`} value={pet.breed} onChange={(e) => updatePet(pet.uid, "breed", e.target.value)} placeholder="opcional" disabled={saving} />
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor={`pet-gender-${pet.uid}`} className="text-sm font-semibold">Sexo (opcional)</label>
                        <select id={`pet-gender-${pet.uid}`} value={pet.gender} onChange={(e) => updatePet(pet.uid, "gender", e.target.value)} className={SELECT_CLASS} disabled={saving}>
                          <option value="">Sin especificar</option>
                          <option value="male">Macho</option>
                          <option value="female">Hembra</option>
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor={`pet-weight-${pet.uid}`} className="text-sm font-semibold">Peso (kg) · Profesional (opcional)</label>
                        <Input id={`pet-weight-${pet.uid}`} type="number" step="0.1" min="0" disabled={!access?.capabilities.administration || saving} value={pet.weight} onChange={(e) => updatePet(pet.uid, "weight", e.target.value)} placeholder="ej. 12.5" aria-invalid={Boolean(feedback.errors[`pet-weight-${pet.uid}`])} aria-describedby={feedback.errors[`pet-weight-${pet.uid}`] ? `pet-weight-${pet.uid}-error` : undefined} />
                        <FieldError id={`pet-weight-${pet.uid}`} message={feedback.errors[`pet-weight-${pet.uid}`]} />
                      </div>
                    </div>


                    {access?.capabilities.administration && <fieldset className="min-w-0 space-y-3 border-0 border-t pt-3">
                      <legend className="pr-2 text-sm font-semibold">Peluquería y domicilio</legend>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <label htmlFor={`pet-groomingPrice-${pet.uid}`} className="text-sm font-semibold">Valor del servicio (COP) (opcional)</label>
                          <Input id={`pet-groomingPrice-${pet.uid}`} type="number" min="0" max="99999999.99" step="0.01" value={pet.groomingPrice} onChange={e => updatePet(pet.uid, "groomingPrice", e.target.value)} placeholder="Por confirmar" disabled={saving} {...feedback.fieldProps(`pet-groomingPrice-${pet.uid}`)} />
                          <FieldError id={`pet-groomingPrice-${pet.uid}`} message={feedback.errors[`pet-groomingPrice-${pet.uid}`]} />
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor={`pet-groomingTransportPrice-${pet.uid}`} className="text-sm font-semibold">Valor del domicilio (COP) (opcional)</label>
                          <Input id={`pet-groomingTransportPrice-${pet.uid}`} type="number" min="0" max="99999999.99" step="0.01" value={pet.groomingTransportPrice} onChange={e => updatePet(pet.uid, "groomingTransportPrice", e.target.value)} placeholder="Por confirmar" disabled={saving} {...feedback.fieldProps(`pet-groomingTransportPrice-${pet.uid}`)} />
                          <FieldError id={`pet-groomingTransportPrice-${pet.uid}`} message={feedback.errors[`pet-groomingTransportPrice-${pet.uid}`]} />
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground">Domicilio adicional al servicio, con recogida y entrega. Vacío: por confirmar. 0: gratuito.</p>
                    </fieldset>}



                    <div className="space-y-1.5">
                      <label htmlFor={`pet-notes-${pet.uid}`} className="text-sm font-semibold">{access?.capabilities.administration ? "Notas" : "Alertas para el manejo"} (opcional)</label>
                      <textarea id={`pet-notes-${pet.uid}`} rows={2} value={pet.notes} onChange={(e) => updatePet(pet.uid, "notes", e.target.value)} placeholder="Alergias, comportamiento… (opcional)" disabled={saving} className={TEXTAREA_CLASS} />
                    </div>
                  </section>
                ))}

                <button
                  type="button"
                  onClick={addPet}
                  disabled={saving}
                  className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-black/[0.1] py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                >
                  <Plus className="h-3.5 w-3.5" /> Agregar otra mascota
                </button>
              </section>
            </div>
          </FormDialogBody>
        </form>

        <FormDialogFooter className="bg-muted/30 py-3 sm:py-4">
          <Button type="button" variant="outline" onClick={() => discard(() => onOpenChange(false))} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="new-owner-pets-form" disabled={saving || Boolean(existingOwner)}>
            {saving ? "Creando…" : "Crear propietario y mascotas"}
          </Button>
        </FormDialogFooter>
      </FormDialogContent>
    </>
  );
}

export function NewOwnerPetsSheet(props: Props) {
  return <ProtectedDialog open={props.open} onOpenChange={props.onOpenChange}>{props.open && <NewOwnerPetsContent {...props} />}</ProtectedDialog>;
}
