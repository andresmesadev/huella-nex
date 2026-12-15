export const BOGOTA_TIMEZONE = "America/Bogota";

export type PriceSource =
  | "manual_override"
  | "pet_agreed_price"
  | "pet_default_price"
  | "service_base_price"
  | "unresolved";

export type PriceResolution = {
  finalPrice: number | null;
  source: PriceSource;
  manualOverride: number | null;
  petAgreedPrice?: number | null;
  petDefaultPrice: number | null;
  serviceBasePrice: number | null;
  servicePrice?: number | null;
  transportPrice?: number | null;
  totalPrice?: number | null;
  transportPending?: boolean;
};

export type AppointmentStatus =
  | "pending"
  | "confirmed"
  | "arrived"
  | "in_progress"
  | "completed"
  | "no_show"
  | "cancelled"
  | string;

export type TodayAppointment = {
  id: string;
  userId?: string;
  date: string;
  status: AppointmentStatus;
  serviceType: string;
  petName: string;
  petType: string;
  clientPhone: string;
  clientName: string | null;
  clientAddress?: string | null;
  clientNeighborhood?: string | null;
  payment?: { transactionId: string | null; status: "pending" | "paid"; needsReview: boolean; total?: number } | null;
  petId: string | null;
  serviceId?: string | null;
  serviceCategory?: string | null;
  staffId?: string | null;
  capacityMinutes?: number | null;
  hasMedicalRecord?: boolean;
  // Operational fields
  serviceName: string | null;
  staffName: string | null;
  finalPrice: number | null;
  priceResolution: PriceResolution | null;
  hasResolvedPrice?: boolean;
  transport?: { mode: string; price: number | null; pending: boolean; zoneId: string | null; zoneName: string | null; address: string | null; neighborhood?: string | null; scope: string | null; sharedWithId: string | null };
  startedAt: string | null;
  endedAt: string | null;
};

export function appointmentNeedsReview(appointment: TodayAppointment): boolean {
  if (!["pending", "confirmed", "arrived", "in_progress"].includes(appointment.status)) return false;
  return appointment.status === "arrived" || appointment.status === "in_progress" ||
    (isGroomingAppointment(appointment) && appointment.finalPrice === null) || !appointment.staffName;
}

export function isGroomingAppointment(appointment: Pick<TodayAppointment, 'serviceCategory' | 'serviceType'>): boolean {
  if (appointment.serviceCategory) return appointment.serviceCategory === 'grooming';
  return /groom|baño|bath|corte|peluquer|spa|deslan|antipulgas|colorimetr/i.test(appointment.serviceType ?? '');
}

export type AppointmentPet = {
  id: string;
  name: string;
  type: string;
};

export type Appointment = {
  id: string;
  userId: string;
  petId: string | null;
  petName: string;
  petType: string;
  pet?: AppointmentPet | null;
  serviceType: string;
  date: string;
  status: AppointmentStatus;
  createdAt: string;
};

export type DateFilter = "today" | "week" | "all";

const PET_TYPE_LABELS: Record<string, string> = {
  dog: "Perro",
  cat: "Gato",
  other: "Otro",
};

const SERVICE_LABELS: Record<string, string> = {
  vet: "Consulta veterinaria",
  veterinary_consultation: "Consulta veterinaria",
  consultation: "Consulta veterinaria",
  grooming: "Baño / Grooming",
  bath_grooming: "Baño / Grooming",
  bath: "Baño / Grooming",
  general_appointment: "Cita general",
  medication: "Medicamentos",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Pendiente",
  confirmed: "Confirmada",
  arrived: "Llegó",
  in_progress: "En atención",
  completed: "Completada",
  no_show: "No asistió",
  cancelled: "Cancelada",
};

export function formatColombiaTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: BOGOTA_TIMEZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatColombiaDateTime(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  const datePart = new Intl.DateTimeFormat("es-CO", {
    timeZone: BOGOTA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);

  const timePart = new Intl.DateTimeFormat("es-CO", {
    timeZone: BOGOTA_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);

  return `${datePart} ${timePart}`;
}

export function formatPet(petName: string, petType: string): string {
  const typeLabel = PET_TYPE_LABELS[petType?.toLowerCase()] ?? petType;
  return `${petName} (${typeLabel})`;
}

export function formatAppointmentPet(appointment: Appointment): string {
  if (appointment.pet) {
    return formatPet(appointment.pet.name, appointment.pet.type);
  }

  return formatPet(appointment.petName, appointment.petType);
}

export function formatService(serviceType: string): string {
  return (
    SERVICE_LABELS[serviceType?.toLowerCase()] ??
    serviceType.replace(/_/g, " ")
  );
}

export function formatStatus(status: AppointmentStatus): string {
  return STATUS_LABELS[status?.toLowerCase()] ?? status;
}

export function formatClient(userId: string): string {
  if (!userId) return "—";
  if (userId.length <= 10) return userId;
  return `${userId.slice(0, 8)}…`;
}

export function statusBadgeClass(status: AppointmentStatus): string {
  switch (status?.toLowerCase()) {
    case "pending":
      return "border-yellow-200 bg-yellow-100 text-yellow-800";
    case "confirmed":
      return "border-info-border bg-blue-100 text-info";
    case "arrived":
      return "border-violet-200 bg-violet-100 text-violet-800";
    case "in_progress":
      return "border-orange-200 bg-orange-100 text-orange-800";
    case "completed":
      return "border-success-border bg-green-100 text-success";
    case "no_show":
      return "border-slate-200 bg-slate-100 text-slate-600";
    case "cancelled":
      return "border-danger-border bg-red-100 text-danger";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

const STATUS_TRANSITIONS: Record<string, { label: string; next: string; variant?: "destructive" | "outline" | "secondary" }[]> = {
  pending: [
    { label: "Confirmar", next: "confirmed" },
    { label: "Cancelar", next: "cancelled", variant: "destructive" },
  ],
  confirmed: [
    { label: "Llegó", next: "arrived" },
    { label: "Cancelar", next: "cancelled", variant: "destructive" },
  ],
  arrived: [
    { label: "En atención", next: "in_progress" },
    { label: "No asistió", next: "no_show", variant: "secondary" },
  ],
  in_progress: [
    { label: "Completar", next: "completed" },
  ],
  completed: [],
  no_show: [],
  cancelled: [],
};

export function getStatusTransitions(status: AppointmentStatus) {
  return STATUS_TRANSITIONS[status] ?? [];
}

export const ARRIVAL_GRACE_MS = 30 * 60 * 1000;

export function arrivalWindowExpired(date: string, nowMs = Date.now()): boolean {
  return new Date(date).getTime() + ARRIVAL_GRACE_MS <= nowMs;
}

function getZonedYmd(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BOGOTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function getDayOfWeekBogota(date: Date): number {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: BOGOTA_TIMEZONE,
    weekday: "short",
  }).format(date);

  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  return map[weekday] ?? 0;
}

function daysDiffInBogota(from: Date, to: Date): number {
  const [fy, fm, fd] = getZonedYmd(from).split("-").map(Number);
  const [ty, tm, td] = getZonedYmd(to).split("-").map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((fromMs - toMs) / 86_400_000);
}

export function isTodayInBogota(iso: string): boolean {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  return getZonedYmd(date) === getZonedYmd(new Date());
}

export function isThisWeekInBogota(iso: string): boolean {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;

  const today = new Date();
  const diff = daysDiffInBogota(date, today);
  const dow = getDayOfWeekBogota(today);
  const mondayDiff = dow === 0 ? -6 : 1 - dow;
  const sundayDiff = dow === 0 ? 0 : 7 - dow;

  return diff >= mondayDiff && diff <= sundayDiff;
}

export function filterAppointments(
  appointments: Appointment[],
  filter: DateFilter
): Appointment[] {
  if (filter === "all") {
    return appointments;
  }

  if (filter === "today") {
    return appointments.filter((a) => isTodayInBogota(a.date));
  }

  return appointments.filter((a) => isThisWeekInBogota(a.date));
}
