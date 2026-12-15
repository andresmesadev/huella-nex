export const appointmentAreas = [
  { key: "grooming", module: "grooming", role: "groomer", label: "Peluquería", minutes: 90 },
  { key: "vet", module: "veterinary", role: "vet", label: "Veterinaria", minutes: 60 },
] as const;

export type Area = (typeof appointmentAreas)[number];
type Capacity = {
  limit: number;
  defaultMinutes: number;
  lastStart: string | null;
  staffLimits: Record<string, number>;
};
export type CapacityConfig = {
  areas: Partial<Record<Area["key"], Capacity>>;
  staff: { id: string; name: string; role: "admin" | "vet" | "groomer" }[];
  modules: string[];
};

export function canEditCapacity(role: string | undefined, modules: string[]) {
  return role === "admin" && appointmentAreas.some(area => modules.includes(area.module));
}

export function capacityDraft(config: CapacityConfig) {
  return appointmentAreas.filter(area => config.modules.includes(area.module)).map(area => {
    const rule = config.areas[area.key];
    return {
      area,
      enabled: Boolean(rule),
      limit: String(rule?.limit ?? 1),
      defaultMinutes: String(rule?.defaultMinutes ?? area.minutes),
      lastStart: rule?.lastStart ?? "",
      staff: config.staff.filter(person => person.role === area.role || person.role === "admin").map(person => ({
        ...person, limit: String(rule?.staffLimits[person.id] ?? 1),
      })),
    };
  });
}

export type CapacityDraft = ReturnType<typeof capacityDraft>;

// Solo datos confirmados por el servidor. Un área sin regla mantiene la
// agenda compartida, que no equivale a imponer un cupo por profesional.
export function capacitySummary(saved: CapacityDraft) {
  return saved.map(({ area, enabled, limit }) => {
    const mode = !enabled ? "Agenda compartida" : limit === "1" ? "1 cupo simultáneo" : `${limit} cupos simultáneos`;
    return `${area.label} · ${mode}`;
  }).join("\n");
}

export async function readCapacityDraft(response: Response) {
  const data = await response.json().catch(() => null) as (CapacityConfig & { error?: string }) | null;
  if (!response.ok || !data?.areas || typeof data.areas !== "object" || Array.isArray(data.areas)
    || !Array.isArray(data.staff) || !Array.isArray(data.modules)) {
    throw new Error(data?.error || "No se pudo verificar la capacidad del establecimiento. Vuelve a consultar los datos.");
  }
  return capacityDraft(data);
}

export function capacityPayload(draft: CapacityDraft): Pick<CapacityConfig, "areas"> {
  const areas: CapacityConfig["areas"] = {};
  for (const row of draft) {
    if (!row.enabled) continue;
    areas[row.area.key] = {
      limit: Number(row.limit),
      defaultMinutes: Number(row.defaultMinutes),
      lastStart: row.lastStart || null,
      // Solo viajan ajustes explícitos. Los profesionales nuevos empiezan con un cupo.
      staffLimits: Object.fromEntries(row.staff.filter(person => Number(person.limit) !== 1)
        .map(person => [person.id, Number(person.limit)])),
    };
  }
  return { areas };
}
