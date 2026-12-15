import { merchandiseExplanation, merchandiseNotice, merchandiseRows, reportMoney, type Merchandise } from "@/lib/pos-reports";

export function MerchandiseReport({ data, print = false }: { data?: Merchandise; print?: boolean }) {
  if (!data || data.reason === "no_sales") return null;
  const notice = merchandiseNotice(data);
  const Heading = print ? "h3" : "h4";
  return <section className="@container min-w-0 break-inside-avoid rounded-xl border border-border p-4 text-sm">
    <Heading className="font-semibold">Margen de productos y resultado operativo</Heading>
    <p className="mt-1 text-muted-foreground">Período seleccionado · {data.units} {data.units === 1 ? "unidad identificada" : "unidades identificadas"}</p>
    {notice && <p className="mt-3 rounded-lg bg-warning-surface p-3 text-amber-900 print:bg-white print:text-black">{notice}</p>}
    <dl className="mt-3 grid min-w-0 gap-3 @md:grid-cols-2">
      {merchandiseRows(data).map(([label, value], index) => (
        <div key={label} className="min-w-0 border-t pt-3">
          <dt className="font-medium">{label}</dt>
          <dd className={`mt-1 font-semibold tabular-nums [overflow-wrap:anywhere] ${value === null ? "text-muted-foreground" : "text-xl"} ${index >= 2 && value !== null ? "text-primary print:text-black" : ""}`}>
            {value === null ? "Sin calcular" : reportMoney(value)}
          </dd>
        </div>
      ))}
    </dl>
    <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{merchandiseExplanation}</p>
  </section>;
}
