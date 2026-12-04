"use client";

import { useId, useState, type FormEvent } from "react";
import { FormDialogBody, FormDialogContent, FormDialogFooter, FormDialogHeader, FormField } from "../form-layout";
import { FormSubmissionError } from "../form-feedback";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { proxyUrl } from "@/lib/api";
import { EXPENSE_CATEGORY_LABELS } from "@/lib/expenses";
import { moneyInCents } from "@/lib/pos-checkout";
import { PAYMENT_METHOD_LABELS } from "@/lib/transactions";

const methods = ["cash", "transfer", "card", "other"] as const;

export function ClosedExpenseAdjustmentDialog({ date, tenant, onClose, onSaved }: {
  date: string;
  tenant?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const prefix = useId();
  const [id] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const amount = moneyInCents(String(form.get("amount") ?? ""));
    if (!amount) {
      setError("Ingresa un valor positivo sin separadores de miles.");
      return;
    }
    setSaving(true);
    try {
      const scope = tenant ? "?tenantId=" + encodeURIComponent(tenant) : "";
      const response = await fetch(proxyUrl("/api/dashboard/expenses/close-adjustments" + scope), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id, date, amount: amount / 100,
          category: form.get("category"), description: form.get("description"),
          paymentMethod: form.get("method"), reason: form.get("reason"),
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.id !== id) throw new Error(body?.error ?? "No se pudo confirmar el ajuste. Comprueba el cierre o reintenta.");
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo confirmar el ajuste.");
    } finally {
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <FormDialogContent showClose={!saving}>
      <FormDialogHeader>
        <DialogTitle>Registrar gasto omitido</DialogTitle>
        <DialogDescription>Fecha del pago {date.split("-").reverse().join("/")}. El ajuste conserva el cierre original y el efectivo contado.</DialogDescription>
      </FormDialogHeader>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => void save(event)}>
        <FormDialogBody>
          <FormSubmissionError message={error} />
          <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2 [&_input]:min-h-11 [&_select]:min-h-11">
            <legend className="sr-only">Datos del egreso omitido</legend>
            <FormField label="Concepto" id={prefix + "-concept"} className="sm:col-span-2">
              <Input id={prefix + "-concept"} name="description" maxLength={200} required />
            </FormField>
            <FormField label="Categoría" id={prefix + "-category"}>
              <NativeSelect id={prefix + "-category"} name="category" defaultValue="" required>
                <option value="" disabled>Selecciona una categoría</option>
                {Object.entries(EXPENSE_CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{key === "salary" ? "Nómina" : label}</option>)}
              </NativeSelect>
            </FormField>
            <FormField label="Valor pagado (COP)" id={prefix + "-amount"}>
              <Input id={prefix + "-amount"} name="amount" inputMode="decimal" required />
            </FormField>
            <FormField label="Medio de pago" id={prefix + "-method"}>
              <NativeSelect id={prefix + "-method"} name="method" defaultValue="" required>
                <option value="" disabled>Selecciona el medio de pago</option>
                {methods.map(method => <option key={method} value={method}>{PAYMENT_METHOD_LABELS[method]}</option>)}
              </NativeSelect>
            </FormField>
            <FormField label="Motivo del ajuste" id={prefix + "-reason"} className="sm:col-span-2">
              <textarea id={prefix + "-reason"} name="reason" className="min-h-20 w-full rounded-lg border bg-background px-3 py-2 text-sm" maxLength={500} required />
            </FormField>
          </fieldset>
        </FormDialogBody>
        <FormDialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button type="submit" disabled={saving}>{saving ? "Guardando…" : "Registrar ajuste"}</Button>
        </FormDialogFooter>
      </form>
    </FormDialogContent>
  </Dialog>;
}
