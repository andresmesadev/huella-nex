"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CalendarClock, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { useActionConfirmation } from "@/components/dashboard/action-confirmation";
import { FormDialogBody, FormDialogContent, FormDialogFooter, FormDialogHeader, FormField, FormSection } from "@/components/dashboard/form-layout";
import { FormSubmissionError } from "@/components/dashboard/form-feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle } from "@/components/ui/dialog";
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
  schedules: Schedule[];
  installments: Installment[];
};
type Schedule = {
  id: string; description: string; category: ExpenseCategory; frequency: Frequency; amount: number; amountIsMonthly: boolean;
  firstDay: number; secondDay: number | null; startsOn: string; editableFrom: string | null;
};
type Editor = { id: string; row?: Installment; schedule?: Schedule };
const FIXED_EXPENSE_LABELS: Partial<Record<ExpenseCategory, string>> = {
  rent: "Arriendo",
  salary: "Nómina",
  utilities: "Servicios públicos",
  other: "Otros gastos",
};
const METHODS: SinglePaymentMethod[] = ["cash", "transfer", "card", "other"];
const field = "grid gap-1.5 text-sm font-medium [&_input]:min-h-12 [&_select]:min-h-12";
const choice = "flex min-h-11 items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium transition-colors hover:bg-muted/50 has-checked:border-primary/50 has-checked:bg-primary/5 has-checked:text-primary [&_input]:accent-primary";
const dateLabel = new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeZone: "UTC" });

function formatDate(date: string) {
  return dateLabel.format(new Date(date + "T00:00:00Z"));
}

function monthNumber(date: string) {
  const [year, month] = date.split("-").map(Number);
  return year * 12 + month;
}

function firstDateOnOrAfter(start: string, day: number) {
  const [year, month] = start.split("-").map(Number);
  function inMonth(offset: number) {
    const lastDay = new Date(Date.UTC(year, month + offset, 0)).getUTCDate();
    return new Date(Date.UTC(year, month + offset - 1, Math.min(day, lastDay))).toISOString().slice(0, 10);
  }
  const payment = inMonth(0);
  return payment < start ? inMonth(1) : payment;
}

function editDates(schedule?: Schedule) {
  if (!schedule) return { startsOn: "", first: "", second: "" };
  const startsOn = schedule.editableFrom && schedule.editableFrom > schedule.startsOn ? schedule.editableFrom : schedule.startsOn;
  return {
    startsOn,
    first: firstDateOnOrAfter(startsOn, schedule.firstDay),
    second: schedule.secondDay === null ? "" : firstDateOnOrAfter(startsOn, schedule.secondDay),
  };
}

function describeSchedule(schedule: Schedule) {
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
  const newExpenseButton = useRef<HTMLButtonElement>(null);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const { confirm, confirmation } = useActionConfirmation();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [monthInput, setMonthInput] = useState(month);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ url: string; data: FixedExpenses } | null>(null);
  const [loadingError, setLoadingError] = useState<{ url: string; error: string } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [category, setCategory] = useState<ExpenseCategory>("rent");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [monthlyPayDate, setMonthlyPayDate] = useState("");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const endpoint = proxyUrl("/api/dashboard/fixed-expenses");
  const tenantScope = tenantQuery(tenant);
  const listUrl = endpoint + tenantScope + (tenantScope ? "&" : "?") + "month=" + encodeURIComponent(month);
  const data = loaded?.url === listUrl ? loaded.data : null;
  const readError = loadingError?.url === listUrl ? loadingError.error : "";
  const monthly = frequency === "monthly";
  const salary = category === "salary";
  const editing = editor?.schedule;
  const initialDates = editDates(editing);
  const dateMinimum = editing?.editableFrom ?? "2000-01-01";
  const sameMonthlyDate = editing?.frequency === "monthly" && monthlyPayDate === initialDates.first;
  const monthlyPayDay = sameMonthlyDate ? editing.firstDay : Number(monthlyPayDate.slice(-2));
  const monthlyDateHint = monthlyPayDay === 31
    ? "Se repite el último día de cada mes."
    : monthlyPayDay > 0
      ? `Se repite el día ${monthlyPayDay} de cada mes.`
      : undefined;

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

  function openEditor(trigger: HTMLButtonElement, { row, schedule }: Omit<Editor, "id"> = {}) {
    editorTrigger.current = trigger;
    setError("");
    setStatus("");
    setCategory(schedule?.category ?? "rent");
    setFrequency(schedule?.frequency ?? "monthly");
    setMonthlyPayDate(schedule?.frequency === "monthly" ? editDates(schedule).first : "");
    if (schedule) {
      const legacySalary = schedule.category === "salary" && schedule.frequency === "semimonthly" && !schedule.amountIsMonthly;
      setAmount(String(legacySalary ? Math.round(schedule.amount * 100) * 2 / 100 : schedule.amount));
    } else {
      setAmount(row ? String(row.expectedAmount) : "");
    }
    setEditor({ id: crypto.randomUUID(), row, schedule });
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
    const firstPayDate = String(values.get("firstPayDate") ?? "");
    const secondPayDate = String(values.get("secondPayDate") ?? "");
    const salaryQuincenas = !row && salary && !monthly;
    const firstDateUnchanged = editing?.frequency === "semimonthly" && firstPayDate === initialDates.first;
    const secondDateUnchanged = editing?.frequency === "semimonthly" && secondPayDate === initialDates.second;
    const firstPayDay = firstDateUnchanged ? editing.firstDay : Number(firstPayDate.slice(-2));
    const secondPayDay = secondDateUnchanged && editing.secondDay !== null ? editing.secondDay : Number(secondPayDate.slice(-2));
    if (salaryQuincenas) {
      if (!firstPayDay || firstPayDay > 15 || secondPayDay < 16) {
        setError("Elige una fecha del 1 al 15 y otra del 16 al último día del mes.");
        return;
      }
      const monthsApart = monthNumber(firstPayDate) - monthNumber(secondPayDate);
      if (monthsApart !== 0 && monthsApart !== 1) {
        setError("Usa fechas del mismo mes o de dos quincenas consecutivas.");
        return;
      }
      if (cents < 2) {
        setError("Ingresa un valor mensual de al menos $0,02 para dividirlo en dos pagos.");
        return;
      }
    }
    let startsOn = String(values.get("startsOn") ?? "");
    if (monthly) {
      startsOn = sameMonthlyDate ? initialDates.startsOn : monthlyPayDate;
    } else if (salaryQuincenas) {
      startsOn = firstDateUnchanged && secondDateUnchanged ? initialDates.startsOn : [firstPayDate, secondPayDate].sort()[0];
    }
    const request = row ? {
      id: editor.id, amount: cents / 100, dueOn: row.dueOn,
      paidOn: values.get("paidOn"), paymentMethod: values.get("paymentMethod"),
    } : {
      id: editor.id, amount: cents / 100, category, frequency,
      description: category === "rent" ? EXPENSE_CATEGORY_LABELS.rent : values.get("description"),
      staffId: values.get("staffId"),
      firstDay: monthly ? monthlyPayDay : salaryQuincenas ? firstPayDay : Number(values.get("firstDay")),
      secondDay: monthly ? null : salaryQuincenas ? secondPayDay : Number(values.get("secondDay")),
      startsOn,
    };
    setSaving(true);
    try {
      const path = row ? "/" + encodeURIComponent(row.scheduleId) + "/pay" : editing ? "/" + encodeURIComponent(editing.id) : "";
      const result = await jsonResponse(await fetch(endpoint + path + tenantScope, {
        method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      }));
      if (!editing && "startsOn" in request && request.startsOn) {
        const startMonth = request.startsOn.slice(0, 7);
        setMonth(startMonth);
        setMonthInput(startMonth);
      }
      setEditor(null);
      setStatus(row
        ? result.status === "voided" ? "Ese pago ya fue anulado. El vencimiento sigue pendiente." : "Pago registrado por " + formatPosMoney(result.amount) + "."
        : editing ? "Gasto fijo actualizado." : "Gasto fijo programado.");
      setRevision(current => current + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo confirmar la operación.");
      if (row || editing) setRevision(current => current + 1);
    } finally {
      setSaving(false);
    }
  }

  async function removeSchedule(scheduleId: string, description: string) {
    if (saving || !await confirm({
      title: "Eliminar gasto fijo",
      description: "Se eliminarán «" + description + "» y sus vencimientos pendientes. Los pagos registrados se conservan.",
      confirmLabel: "Eliminar",
      destructive: true,
    })) return;
    setError("");
    setStatus("");
    setSaving(true);
    try {
      await jsonResponse(await fetch(endpoint + "/" + encodeURIComponent(scheduleId) + tenantScope, { method: "DELETE" }));
      setStatus("Gasto fijo eliminado.");
      setRevision(current => current + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo eliminar el gasto fijo.");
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
  const firstHalf = Math.floor((cents ?? 0) / 2);
  const monthlyDate = <FormField key="monthly" id={inputId + "-monthly-date"} label="Día de pago" hint={monthlyDateHint}>
    <Input id={inputId + "-monthly-date"} name="monthlyPayDate" type="date" min={dateMinimum} max="9999-12-31" value={monthlyPayDate} onChange={event => setMonthlyPayDate(event.target.value)} aria-describedby={monthlyDateHint ? inputId + "-monthly-date-hint" : undefined} required />
  </FormField>;

  return <section className="space-y-4" aria-label="Gastos fijos">
    {confirmation}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <form method="get" aria-label="Consultar vencimientos por mes" className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); setMonth(monthInput); }}>
        <label className={field}>Mes de vencimiento<Input name="month" type="month" required pattern="[2-9][0-9]{3}-(0[1-9]|1[0-2])" value={monthInput} onChange={event => setMonthInput(event.target.value)} /></label>
        <Button type="submit" variant="outline" className="min-h-12">Consultar</Button>
      </form>
      <Button ref={newExpenseButton} type="button" className="min-h-12" onClick={event => openEditor(event.currentTarget)} disabled={saving || !data}><Plus aria-hidden="true" /> Nuevo gasto fijo</Button>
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
                <p className="text-sm text-muted-foreground">{formatDate(row.dueOn)} · {FIXED_EXPENSE_LABELS[row.category] ?? EXPENSE_CATEGORY_LABELS[row.category]}</p>
                {row.payment && <p className="text-sm text-muted-foreground">Pagado el {formatDate(row.payment.paidOn)} · {PAYMENT_METHOD_LABELS[row.payment.paymentMethod]}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold tabular-nums">{formatPosMoney(row.payment?.amount ?? row.expectedAmount)}</span>
                <Badge variant={row.payment ? "secondary" : "outline"}>{row.payment ? "Pagado" : "Pendiente"}</Badge>
                {!row.payment && <Button type="button" variant="outline" disabled={saving} onClick={event => openEditor(event.currentTarget, { row })}>Registrar pago</Button>}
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
                <p className="text-sm text-muted-foreground">{describeSchedule(schedule)} · {formatPosMoney(schedule.amount)} {schedule.amountIsMonthly ? "al mes" : "por pago"} · Desde {formatDate(schedule.startsOn)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={saving} aria-label={"Editar " + schedule.description}
                  onClick={event => openEditor(event.currentTarget, { schedule })}><Pencil aria-hidden="true" /> Editar</Button>
                <Button type="button" variant="destructive" disabled={saving} aria-label={"Eliminar " + schedule.description}
                  onClick={() => void removeSchedule(schedule.id, schedule.description)}><Trash2 aria-hidden="true" /> Eliminar</Button>
              </div>
            </li>
          ))}
        </ul>
      </details>}
    </>}

    <Dialog open={editor !== null} onOpenChange={open => { if (!open && !saving) { setEditor(null); setError(""); } }}>
      {editor && <FormDialogContent
        className={editor.row ? "max-w-lg" : "max-w-2xl"}
        showClose={!saving}
        onCloseAutoFocus={event => {
          const trigger = editorTrigger.current;
          const target = trigger?.isConnected && !trigger.disabled ? trigger : newExpenseButton.current;
          if (target && !target.disabled) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <FormDialogHeader className="py-4 sm:py-5">
          <div className="flex items-start gap-3">
            <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary min-[360px]:grid" aria-hidden="true">
              {editor.row ? <Wallet className="size-5" /> : <CalendarClock className="size-5" />}
            </span>
            <div className="min-w-0 space-y-1">
              <DialogTitle>{editor.row ? "Registrar pago" : editing ? "Editar gasto fijo" : "Nuevo gasto fijo"}</DialogTitle>
              <DialogDescription className="wrap-anywhere">{editor.row
                ? editor.row.description + " · Vence el " + formatDate(editor.row.dueOn)
                : editing?.description ?? "Programa los vencimientos y confirma cada pago al realizarlo."}</DialogDescription>
            </div>
          </div>
        </FormDialogHeader>
        <form method="post" aria-label={editor.row ? "Datos del pago" : "Configuración del gasto fijo"} className="flex min-h-0 flex-1 flex-col" onSubmit={event => void submit(event)}>
          <FormDialogBody className="space-y-4 overscroll-contain">
            <FormSubmissionError message={error} />
            <fieldset disabled={saving} className="min-w-0 space-y-4 [&_input:not([type=radio])]:min-h-11">
              <FormSection title={editor.row ? "Datos del pago" : "Datos del gasto"} className="pt-2">
                <div className="grid items-end gap-x-4 gap-y-3 sm:grid-cols-2">
                  {!editor.row && <>
                    {editing ? <div>
                      <p className="text-sm font-semibold">Categoría</p>
                      <p className="mt-2 text-sm">{FIXED_EXPENSE_LABELS[category] ?? EXPENSE_CATEGORY_LABELS[category]}</p>
                    </div> : <FormField id={inputId + "-category"} label="Categoría" className={category === "rent" ? "sm:col-span-2" : undefined}>
                      <NativeSelect id={inputId + "-category"} name="category" value={category} onChange={event => setCategory(event.target.value as ExpenseCategory)}>
                        {Object.entries(FIXED_EXPENSE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                      </NativeSelect>
                    </FormField>}
                    {category === "salary" && !editing && <FormField id={inputId + "-staff"} label="Persona">
                      <NativeSelect id={inputId + "-staff"} name="staffId" required defaultValue="">
                        <option value="" disabled>{data?.staff.length ? "Selecciona a la persona" : "No hay personal activo con contrato fijo"}</option>
                        {data?.staff.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
                      </NativeSelect>
                    </FormField>}
                    {category !== "salary" && category !== "rent" && <FormField id={inputId + "-description"} label="Concepto">
                      <Input id={inputId + "-description"} name="description" defaultValue={editing?.description} required maxLength={200} />
                    </FormField>}
                  </>}
                  <FormField id={inputId + "-amount"} label={editor.row ? "Valor pagado (COP)" : monthly || salary ? "Valor mensual" : "Valor por quincena"}>
                    <Input id={inputId + "-amount"} name="amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} required />
                  </FormField>
                  {editor.row ? <FormField id={inputId + "-paid-on"} label="Fecha de pago">
                    <Input id={inputId + "-paid-on"} name="paidOn" type="date" defaultValue={today} max={today} required />
                  </FormField> : !salary && (monthly ? monthlyDate : <FormField key="semimonthly" id={inputId + "-starts-on"} label="Fecha de inicio">
                    <Input id={inputId + "-starts-on"} name="startsOn" type="date" min={dateMinimum} max="9999-12-31" defaultValue={initialDates.startsOn || today} required />
                  </FormField>)}
                </div>
              </FormSection>
              {editor.row ? <FormSection title="Medio de pago" className="pt-2">
                <div className="grid gap-2 min-[380px]:grid-cols-2">
                  {METHODS.map(method => <label key={method} className={choice}>
                    <input type="radio" name="paymentMethod" required value={method} />
                    {PAYMENT_METHOD_LABELS[method]}
                  </label>)}
                </div>
              </FormSection> : <FormSection title="Programación" className="space-y-3 pt-2">
                {editing?.editableFrom && <p className="text-sm text-muted-foreground">
                  Puedes programar los cambios a partir del {formatDate(editing.editableFrom)}. Los pagos registrados conservan sus datos.
                </p>}
                <fieldset className="grid grid-cols-2 gap-2">
                  <legend className="mb-2 text-sm font-semibold">Frecuencia de pago</legend>
                  <label className={choice}><input type="radio" name="frequency" value="monthly" checked={monthly} onChange={() => setFrequency("monthly")} /> Mensual</label>
                  <label className={choice}><input type="radio" name="frequency" value="semimonthly" checked={!monthly} onChange={() => setFrequency("semimonthly")} /> Quincenal</label>
                </fieldset>
                {salary && monthly && <div className="grid gap-4 sm:grid-cols-2">{monthlyDate}</div>}
                {salary && !monthly && <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField id={inputId + "-first-pay"} label="Fecha de la primera quincena" hint="Del 1 al 15">
                      <Input id={inputId + "-first-pay"} name="firstPayDate" type="date" min={dateMinimum} max="9999-12-31" defaultValue={editing?.secondDay ? initialDates.first : undefined} aria-describedby={inputId + "-first-pay-hint"} required />
                    </FormField>
                    <FormField id={inputId + "-second-pay"} label="Fecha de la segunda quincena" hint="Del 16 al último día del mes">
                      <Input id={inputId + "-second-pay"} name="secondPayDate" type="date" min={dateMinimum} max="9999-12-31" defaultValue={initialDates.second} aria-describedby={inputId + "-second-pay-hint"} required />
                    </FormField>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {cents && firstHalf
                      ? cents % 2 === 0
                        ? `Dos pagos de ${formatPosMoney(firstHalf / 100)} al mes.`
                        : `Primera quincena ${formatPosMoney(firstHalf / 100)} · Segunda quincena ${formatPosMoney((cents - firstHalf) / 100)}`
                      : "El valor mensual se divide entre las dos quincenas."}
                  </p>
                </>}
                {!salary && !monthly && <div className="grid items-end gap-4 sm:grid-cols-2">
                  <FormField id={inputId + "-first-day"} label="Día de la primera quincena">
                    <Input id={inputId + "-first-day"} name="firstDay" type="number" min={1} max={15} defaultValue={editing?.secondDay ? editing.firstDay : 15} required />
                  </FormField>
                  <FormField id={inputId + "-second-day"} label="Día de la segunda quincena">
                    <Input id={inputId + "-second-day"} name="secondDay" type="number" min={16} max={31} defaultValue={editing?.secondDay ?? 31} aria-describedby={inputId + "-day-hint"} required />
                  </FormField>
                  <p id={inputId + "-day-hint"} className="text-xs text-muted-foreground sm:col-span-2">El día 31 equivale al último día del mes.</p>
                </div>}
              </FormSection>}
            </fieldset>
          </FormDialogBody>
          <FormDialogFooter className="grid grid-cols-[auto_minmax(0,1fr)] items-center bg-muted/20 sm:flex sm:justify-end">
            <Button type="button" variant="outline" disabled={saving} onClick={() => { setEditor(null); setError(""); }}>Cancelar</Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Guardando…" : editor.row ? "Registrar pago" + (cents ? " de " + formatPosMoney(cents / 100) : "") : editing ? "Guardar cambios" : "Guardar gasto fijo"}
            </Button>
          </FormDialogFooter>
        </form>
      </FormDialogContent>}
    </Dialog>
  </section>;
}
