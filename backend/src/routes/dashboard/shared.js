// Utilidades compartidas entre todos los subrouters del dashboard
const { resolveAppointmentTotal, isDeferredAppointmentPrice } = require("../../services/domain/price-resolver.service");

const BOGOTA_OFFSET_MS = 5 * 3600 * 1000; // UTC-5

function getBogotaYmd() {
  const bogota = new Date(Date.now() - BOGOTA_OFFSET_MS);
  return bogota.toISOString().slice(0, 10);
}

function bogotaDayStart(ymd) {
  return new Date(`${ymd}T05:00:00.000Z`);
}

const APPOINTMENT_INCLUDE = {
  user:    { select: { phone: true, name: true, address: true, neighborhood: true } },
  pet:     { select: { name: true, type: true, defaultGroomingPrice: true, defaultGroomingWithTransportPrice: true, defaultGroomingTransportPrice: true, defaultGroomingTransportMode: true } },
  transportSharedWith: { select: { id: true, tenantId: true, userId: true, status: true, transportMode: true, transportPrice: true } },
  service: { select: { name: true, category: { select: { name: true } }, basePrice: true,
    priceRules: { where: { active: true, targetType: "pet" }, select: { targetId: true, price: true } },
  } },
  staff:   { select: { name: true } },
  transactions: { where: { origin: 'system_appointment_completed', status: 'active' }, select: { id: true, paidAt: true, recordedActorId: true, total: true } },
};

function mapAppointmentRow(a) {
  const priceResolution = resolveAppointmentTotal(a);
  return {
    id: a.id,
    userId: a.userId,
    date: a.date,
    ...(a.capacityMinutes != null ? { capacityMinutes: a.capacityMinutes } : {}),
    status: a.status,
    serviceType: a.serviceType,
    petName: a.pet?.name ?? a.petName,
    petType: a.pet?.type ?? a.petType,
    clientPhone: a.user?.phone ?? "",
    clientName: a.user?.name ?? null,
    clientAddress: a.user?.address ?? null,
    clientNeighborhood: a.user?.neighborhood ?? null,
    payment: a.transactions?.[0] ? { transactionId: a.transactions[0].id, status: a.transactions[0].paidAt == null ? 'pending' : 'paid', needsReview: a.transactions[0].paidAt == null || !a.transactions[0].recordedActorId, total: Number(a.transactions[0].total) } : isDeferredAppointmentPrice(a) ? { transactionId: null, status: 'pending', needsReview: true } : null,
    petId: a.petId ?? null,
    serviceId: a.serviceId ?? null,
    serviceName: a.service?.name ?? null,
    serviceCategory: a.service?.category?.name ?? null,
    staffId: a.staffId ?? null,
    staffName: a.staff?.name ?? null,
    finalPrice: priceResolution.totalPrice,
    transport: { mode: a.transportMode ?? "none", price: priceResolution.transportPrice, pending: priceResolution.transportPending,
      zoneId: a.transportZoneId ?? null, zoneName: a.transportZoneName ?? null, address: a.transportAddress ?? null,
      neighborhood: a.transportNeighborhood ?? null, scope: a.transportScope ?? null, sharedWithId: a.transportSharedWithId ?? null },
    priceResolution,
    startedAt: a.startedAt?.toISOString() ?? null,
    endedAt: a.endedAt?.toISOString() ?? null,
  };
}

function mapMedicalRecord(r) {
  return {
    id: r.id,
    version: r.version ?? 1,
    appointmentId: r.appointmentId ?? null,
    staffId: r.staffId ?? null,
    staffName: r.staff?.name ?? null,
    createdByStaffName: r.createdByStaff?.name ?? null,
    updatedByStaffName: r.updatedByStaff?.name ?? null,
    type: r.type,
    title: r.title,
    detail: r.detail ?? null,
    date: r.date?.toISOString() ?? null,
    reason: r.reason ?? null,
    findings: r.findings ?? null,
    diagnosis: r.diagnosis ?? null,
    treatment: r.treatment ?? null,
    recommendations: r.recommendations ?? null,
    weight: r.weight ?? null,
    nextControlAt: r.nextControlAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt?.toISOString() ?? null,
  };
}

function appointmentKind(appt) {
  const st = (appt.serviceType ?? "").toLowerCase();
  const cat = (appt.service?.category?.name ?? "").toLowerCase();
  if (appt.status === "cancelled") return "cancelled";
  if (appt.status === "no_show") return "no_show";
  if (cat === "veterinary" || st.includes("consulta") || st.includes("veterinar") || st.includes("vet"))
    return "consultation";
  if (cat === "grooming" || st.includes("baño") || st.includes("grooming") || st.includes("peluquer"))
    return "grooming";
  return "other_appt";
}

function standaloneRecordKind(record) {
  if (record.type !== "note") return record.type;

  const text = `${record.title ?? ""} ${record.detail ?? ""}`
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

  if (text.includes("desparasit")) return "deworming";
  if (text.includes("imagen") || text.includes("foto")) return "image";
  if (
    text.includes("examen") ||
    text.includes("laboratorio") ||
    text.includes("rayos x") ||
    text.includes("ecografia")
  ) {
    return "exam";
  }
  if (text.includes("tratamiento")) return "treatment";
  return "note";
}

function mapTransaction(t) {
  return {
    id: t.id,
    tenantId: t.tenantId ?? null,
    userId: t.userId ?? null,
    clientName: t.user?.name ?? null,
    clientPhone: t.user?.phone ?? null,
    petId: t.petId ?? null,
    petName: t.pet?.name ?? null,
    petType: t.pet?.type ?? null,
    appointmentId: t.appointmentId ?? null,
    total: Number(t.total),
    paymentMethod: t.paymentMethod,
    cashAmount: t.cashAmount == null ? null : Number(t.cashAmount),
    transferAmount: t.transferAmount == null ? null : Number(t.transferAmount),
      recordedBy: t.recordedActorId ? { id: t.recordedActorId, name: t.recordedActorName, role: t.recordedActorRole } : null,
    notes: t.notes ?? null,
    paidAt: t.paidAt?.toISOString() ?? null,
    paymentStatus: t.paidAt == null ? 'pending' : 'paid',
    createdAt: t.createdAt.toISOString(),
    // Aditivos — Entregable Puente (ADR 005/007: origin; patrón de anulación)
    origin: t.origin,
    status: t.status,
    voidedAt: t.voidedAt?.toISOString() ?? null,
    voidReason: t.voidReason ?? null,
    items: (t.items ?? []).map((i) => ({
      id: i.id,
      appointmentComponent: i.appointmentComponent ?? null,
      serviceId: i.serviceId ?? null,
      performedByStaffId: i.performedByStaffId ?? null,
      description: i.description,
        itemKind: i.itemKind ?? "legacy",
      quantity: i.quantity,
      productId: i.productId ?? null,
      presentation: i.presentationSnapshot ?? null,
      productCode: i.productCodeSnapshot ?? null,
      priceSource: i.priceSourceSnapshot ?? null,
      priceVersion: i.priceVersionSnapshot ?? null,
      inventoryReturn: i.inventoryReturn ? { id: i.inventoryReturn.id, disposition: i.inventoryReturn.disposition, quantity: i.inventoryReturn.quantity, recordedAt: i.inventoryReturn.recordedAt.toISOString() } : null,
      unitPrice: Number(i.unitPrice),
      total: Number(i.total),
    })),
  };
}

module.exports = {
  getBogotaYmd,
  bogotaDayStart,
  APPOINTMENT_INCLUDE,
  mapAppointmentRow,
  mapMedicalRecord,
  appointmentKind,
  standaloneRecordKind,
  mapTransaction,
};
