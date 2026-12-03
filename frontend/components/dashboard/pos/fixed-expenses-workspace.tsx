"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { useActionConfirmation } from "@/components/dashboard/action-confirmation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { proxyUrl } from "@/lib/api";
import { EXPENSE_CATEGORY_LABELS, type ExpenseCategory } from "@/lib/expenses";
import { formatPosMoney, moneyInCents } from "@/lib/pos-checkout";
import { PAYMENT_METHOD_LABELS, type SinglePaymentMethod } from "@/lib/transactions";
import { tenantQuery, useTenant } from "@/lib/use-tenant";

type Frequency = "monthly" | "semimonthly";
type Installment = {
  scheduleId: string;
  description: string;
  category: ExpenseCategory;
  dueOn: string;
  expectedAmount: number;
  payment: { id: string; amount: number; paidOn: string; paymentMethod: SinglePaymentMethod; status: string } | null;
};
type FixedExpenses = {
  staff: { id: string; name: string }[];
  schedules: {
    id: string; description: string; frequency: Frequency; amount: number;
    firstDay: number; secondDay: number | null; startsOn: string;
  }[];
  installments: Installment[];
};
type Editor = { id: string; row?: Installment };
const METHODS: SinglePaymentMethod[] = ["cash", "transfer", "card", "other"];
const field = "grid gap-1.5 text-sm font-medium [&_input]:min-h-12 [&_select]:min-h-12";
const dateLabel = new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeZone: "UTC" });

function formatDate(date: string) {
  return dateLabel.format(new Date(date + "T00:00:00Z"));
}

function describeSchedule(schedule: FixedExpenses["schedules"][number]) {
  const day = (value: number) => value === 31 ? "último día" : String(value);
  return schedule.secondDay === null
    ? "Mensual · " + day(schedule.firstDay)
    : "Quincenal · " + day(schedule.firstDay) + " y " + day(schedule.secondDay);
}

async function jsonResponse(response: Response) {
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "No se pudo completar la operación. Intenta de nuevo.");
  return result;
}

export function FixedExpensesWorkspace({ today }: { today: string }) {
  const tenant = useTenant();
  const inputId = useId();
  const { confirm, confirmation } = useActionConfirmation();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [monthInput, setMonthInput] = useState(month);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ url: string; data: FixedExpenses } | null>(null);
  const [loadingError, setLoadingError] = useState<{ url: string; error: string } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [category, setCategory] = useState<ExpenseCategory>("rent");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const endpoint = proxyUrl("/api/dashboard/fixed-expenses");
  const tenantScope = tenantQuery(tenant);
  const listUrl = endpoint + tenantScope + (tenantScope ? "&" : "?") + "month=" + encodeURIComponent(month);
  const data = loaded?.url === listUrl ? loaded.data : null;
  const readError = loadingError?.url === listUrl ? loadingError.error : "";

  useEffect(() => {
    const request = new AbortController();
    void fetch(listUrl, { cache: "no-store", signal: request.signal })
      .then(jsonResponse)
      .then((result: FixedExpenses) => {
        if (!request.signal.aborted) {
          setLoaded({ url: listUrl, data: result });
          setLoadingError(null);
        }
      })
      .catch((cause: Error) => {
        if (!request.signal.aborted) setLoadingError({ url: listUrl, error: cause.message });
      });
    return () => request.abort();
  }, [listUrl, revision]);

  function openEditor(row?: Installment) {
    setError("");
    setStatus("");
    setCategory("rent");
    setFrequency("monthly");
    setAmount(row ? String(row.expectedAmount) : "");
    setEditor({ id: crypto.randomUUID(), row });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || saving) return;
    setError("");
    const values = new FormData(event.currentTarget);
    const cents = moneyInCents(amount);
    if (!cents) {
      setError("Ingresa un valor positivo sin separadores de miles.");
      return;
    }
    const row = editor.row;
    const request = row ? {
      id: editor.id, amount: cents / 100, dueOn: row.dueOn,
      paidOn: values.get("paidOn"), paymentMethod: values.get("paymentMethod"),
    } : {
      id: editor.id, amount: cents / 100, category, frequency,
      description: values.get("description"), staffId: values.get("staffId"),
      firstDay: Number(values.get("firstDay")),
      secondDay: frequency === "semimonthly" ? Number(values.get("secondDay")) : null,
      startsOn: String(values.get("startsOn")),
    };
    setSaving(true);
    try {
      const path = row ? "/" + encodeURIComponent(row.scheduleId) + "/pay" : "";
      const result = await jsonResponse(await fetch(endpoint + path + tenantScope, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      }));
      if ("startsOn" in request && request.startsOn) {
        const startMonth = request.startsOn.slice(0, 7);
        setMonth(startMonth);
        setMonthInput(startMonth);
      }
      setEditor(null);
      setStatus(row
        ? result.status === "voided" ? "Ese pago ya fue anulado. El vencimiento sigue pendiente." : "Pago registrado por " + formatPosMoney(result.amount) + "."
        : "Gasto fijo programado.");
      setRevision(current => current + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo confirmar la operación.");
      if (row) setRevision(current => current + 1);
    } finally {
      setSaving(false);
    }
  }

  async function stop(scheduleId: string, description: string) {
    if (saving || !await confirm({
      title: "Suspender gasto fijo",
      description: "«" + description + "» dejará de generar vencimientos después de hoy. Los pagos y vencimientos anteriores se conservan.",
      confirmLabel: "Suspender",
    })) return;
    setError("");
    setStatus("");
    setSaving(true);
    try {
      await jsonResponse(await fetch(endpoint + "/" + encodeURIComponent(scheduleId) + "/stop" + tenantScope, { method: "POST" }));
      setStatus("Gasto fijo suspendido.");
      setRevision(current => current + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo suspender el gasto fijo.");
    } finally {
      setSaving(false);
    }
  }

  const totals = (data?.installments ?? []).reduce((summary, row) => {
    if (row.payment) summary.paid += Math.round(row.payment.amount * 100);
    else summary.pending += Math.round(row.expectedAmount * 100);
    return summary;
  }, { paid: 0, pending: 0 });
  const cents = moneyInCents(amount);

  return <section className="space-y-4" aria-label="Gastos fijos">
    {confirmation}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <form method="get" aria-label="Consultar vencimientos por mes" className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); setMonth(monthInput); }}>
        <label className={field}>Mes de vencimiento<Input name="month" type="month" required pattern="[2-9][0-9]{3}-(0[1-9]|1[0-2])" value={monthInput} onChange={event => setMonthInput(event.target.value)} /></label>
        <Button type="submit" variant="outline" className="min-h-12">Consultar</Button>
      </form>
      <Button type="button" className="min-h-12" onClick={() => openEditor()} disabled={saving || !data}><Plus aria-hidden="true" /> Nuevo gasto fijo</Button>
    </div>

    <div role="status" aria-live="polite" className={status ? "text-sm font-medium text-primary" : "sr-only"}>{status}</div>
    {!editor && error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {readError && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border p-4 text-sm">
      <span>{readError}</span><Button type="button" variant="outline" onClick={() => setRevision(current => current + 1)}>Reintentar</Button>
    </div>}
    {!data && !readError && <p role="status" className="rounded-xl border p-5 text-sm">Cargando vencimientos…</p>}
    {data && <>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border bg-card p-4"><dt className="text-sm text-muted-foreground">Pendiente del mes</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{formatPosMoney(totals.pending / 100)}</dd></div>
        <div className="rounded-xl border bg-card p-4"><dt className="text-sm text-muted-foreground">Pagado de estos vencimientos</dt><dd className="mt-1 text-xl font-semibold tabular-nums text-primary">{formatPosMoney(totals.paid / 100)}</dd></div>
      </dl>
      <section className="overflow-hidden rounded-xl border bg-card" aria-label="Vencimientos del mes">
        <h3 className="border-b px-4 py-3 font-semibold">Vencimientos del mes</h3>
        {data.installments.length ? <ul className="divide-y">
          {data.installments.map(row => (
            <li key={row.scheduleId + row.dueOn} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="wrap-anywhere font-semibold">{row.description}</p>
                <p className="text-sm text-muted-foreground">{formatDate(row.dueOn)} · {EXPENSE_CATEGORY_LABELS[row.category]}</p>
                {row.payment && <p className="text-sm text-muted-foreground">Pagado el {formatDate(row.payment.paidOn)} · {PAYMENT_METHOD_LABELS[row.payment.paymentMethod]}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold tabular-nums">{formatPosMoney(row.payment?.amount ?? row.expectedAmount)}</span>
                <Badge variant={row.payment ? "secondary" : "outline"}>{row.payment ? "Pagado" : "Pendiente"}</Badge>
                {!row.payment && <Button type="button" variant="outline" disabled={saving} onClick={() => openEditor(row)}>Registrar pago</Button>}
              </div>
            </li>
          ))}
        </ul> : <p className="px-4 py-5 text-sm text-muted-foreground">No hay vencimientos programados en este mes.</p>}
      </section>
      {data.schedules.length > 0 && <details className="rounded-xl border bg-card">
        <summary className="cursor-pointer p-4 font-semibold">Gastos fijos programados</summary>
        <ul className="divide-y border-t">
          {data.schedules.map(schedule => (
            <li key={schedule.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0"><p className="wrap-anywhere font-semibold">{schedule.description}</p>
                <p className="text-sm text-muted-foreground">{describeSchedule(schedule)} · {formatPosMoney(schedule.amount)} por pago · Desde {formatDate(schedule.startsOn)}</p>
              </div>
              <Button type="button" variant="outline" disabled={saving} onClick={() => void stop(schedule.id, schedule.description)}>Suspender</Button>
            </li>
          ))}
        </ul>
      </details>}
    </>}

    <Dialog open={editor !== null} onOpenChange={open => { if (!open && !saving) { setEditor(null); setError(""); } }}>
      {editor && <DialogContent className="max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editor.row ? "Registrar pago" : "Nuevo gasto fijo"}</DialogTitle>
          <DialogDescription>{editor.row
            ? editor.row.description + " · Vence el " + formatDate(editor.row.dueOn)
            : "Configura los vencimientos y confirma cada pago cuando lo realices."}</DialogDescription>
        </DialogHeader>
        <form method="post" aria-label={editor.row ? "Datos del pago" : "Configuración del gasto fijo"} className="grid gap-4" onSubmit={event => void submit(event)}>
          {!editor.row && <>
            <div className={field}><label htmlFor={inputId + "-category"}>Categoría</label><NativeSelect id={inputId + "-category"} name="category" value={category} onChange={event => setCategory(event.target.value as ExpenseCategory)}>
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{key === "salary" ? "Sueldo fijo" : label}</option>)}
            </NativeSelect></div>
            {category === "salary" ? <div className={field}><label htmlFor={inputId + "-staff"}>Persona</label><NativeSelect id={inputId + "-staff"} name="staffId" required defaultValue="">
              <option value="" disabled>{data?.staff.length ? "Selecciona a la persona" : "No hay personal activo"}</option>
              {data?.staff.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </NativeSelect></div> : <label className={field}>Concepto<Input name="description" required maxLength={200} /></label>}
            <fieldset className="grid grid-cols-2 gap-2 text-sm">
              <legend className="mb-1.5 font-medium">Frecuencia de pago</legend>
              <label className="flex min-h-12 items-center gap-2 rounded-lg border px-3"><input type="radio" name="frequency" value="monthly" checked={frequency === "monthly"} onChange={() => setFrequency("monthly")} /> Mensual</label>
              <label className="flex min-h-12 items-center gap-2 rounded-lg border px-3"><input type="radio" name="frequency" value="semimonthly" checked={frequency === "semimonthly"} onChange={() => setFrequency("semimonthly")} /> Quincenal</label>
            </fieldset>
            <div key={frequency} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={field}>{frequency === "monthly" ? "Día de vencimiento" : "Día de la primera quincena"}<Input name="firstDay" type="number" min={1} max={frequency === "monthly" ? 31 : 15} defaultValue={frequency === "monthly" ? 1 : 15} required /></label>
              {frequency === "semimonthly" && <label className={field}>Día de la segunda quincena<Input name="secondDay" type="number" min={16} max={31} defaultValue={31} required /></label>}
            </div>
            <p className="text-xs text-muted-foreground">El día 31 equivale al último día del mes.</p>
            <label className={field}>Vigente desde<Input type="date" name="startsOn" defaultValue={today} required /></label>
          </>}
          <label className={field}>{editor.row ? "Valor pagado (COP)" : "Valor por vencimiento (COP)"}<Input name="amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} required /></label>
          {editor.row && <>
            <label className={field}>Fecha de pago<Input name="paidOn" type="date" defaultValue={today} max={today} required /></label>
            <fieldset className="grid grid-cols-2 gap-2 text-sm">
              <legend className="mb-1.5 font-medium">Medio de pago</legend>
              {METHODS.map(method => <label key={method} className="flex min-h-12 items-center gap-2 rounded-lg border px-3"><input type="radio" name="paymentMethod" required value={method} />{PAYMENT_METHOD_LABELS[method]}</label>)}
            </fieldset>
          </>}
          {error && <p role="alert" className="rounded-lg bg-danger-surface p-3 text-sm text-red-800">{error}</p>}
          <DialogFooter className="[&_button]:min-h-12">
            <Button type="button" variant="outline" disabled={saving} onClick={() => { setEditor(null); setError(""); }}>Cancelar</Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Guardando…" : editor.row ? "Registrar pago" + (cents ? " de " + formatPosMoney(cents / 100) : "") : "Guardar gasto fijo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>}
    </Dialog>
  </section>;
}
