const prisma = require("../lib/prisma");
const { activePet, lockContactArchive } = require("./contact-archive.service");
const logger = require("../lib/logger");
const { findPetByNameAndOwner, findOrCreatePet } = require("./pet.service");
const { resetGroomingReminderForPet } = require("./reminder.service");
const availabilityDb = require("./availability-db.service");
const { reservationSlotMinutes } = require("../lib/reservation-slot");
const { reserveCapacity } = require("./agenda-capacity.service");
const { SERVICE_TYPES, toDateKey } = require("./availability.service");
const { SlotAlreadyBookedError } = require("./errors/slot-already-booked.error");
const { isDuplicatePetAppointment, DuplicatePetAppointmentError } = require('./errors/duplicate-pet-appointment.error');

const APPOINTMENT_CONFLICT_UNIQUE_CONSTRAINT = "appointment_tenant_bucket_slot_active_unique";
const {
  TIMEZONE,
  zonedDateTimeToUtc,
  dayBoundsInTimezone,
  getDecimalHourInTimezone,
  isMinutePrecisionHour,
  formatSlotForUser,
  formatInTimeZone,
} = require("../lib/timezone");

const MAX_USER_APPOINTMENTS = 3;

const APPOINTMENT_SERVICE_LABELS = {
  vet: "Veterinaria",
  grooming: "Grooming",
  general_appointment: "Cita general",
  medication: "Medicamentos",
};

const VET_BUCKET_TYPES = new Set(["vet", "general_appointment", "medication"]);

const GROOMING_SERVICE_NAMES = new Set([
  "grooming",
  "baño básico",
  "baño + corte",
  "baño medicado",
  "baño antipulgas",
  "spa canino/felino",
  "deslanado",
  "colorimetría",
]);

const mapToAvailabilityServiceType = (serviceType) => {
  const type = String(serviceType || "").trim().toLowerCase();
  if (GROOMING_SERVICE_NAMES.has(type)) return SERVICE_TYPES.GROOMING;
  if (VET_BUCKET_TYPES.has(type)) return SERVICE_TYPES.VET;
  return type;
};

/**
 * Instant UTC para PostgreSQL: dateKey + hour interpretados en America/Bogota.
 */
const buildAppointmentDateTime = (dateKey, hour) => {
  const key = String(dateKey || "").trim();
  const h = Number(hour);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !isMinutePrecisionHour(h)) {
    throw new Error("Invalid dateKey or hour for appointment");
  }

  return zonedDateTimeToUtc(key, h);
};

/**
 * Mapea servicio de sesión/OpenAI al tipo usado en agenda.
 */
const mapSessionServiceType = (requestedService) => {
  const s = String(requestedService || "").trim();

  if (s === "bath_grooming") return "grooming";
  if (s === "veterinary_consultation" || s === "medication") return "vet";
  if (s === "general_appointment") return "general_appointment";
  return s || "general_appointment";
};

const ACTIVE_APPOINTMENT_STATUSES = ["pending", "confirmed"];

/**
 * Mapea serviceType de DB al valor de sesión/OpenAI.
 */
const mapDbServiceTypeToSession = (serviceType) => {
  const s = String(serviceType || "").trim().toLowerCase();

  if (GROOMING_SERVICE_NAMES.has(s)) return "bath_grooming";
  if (s === "vet") return "veterinary_consultation";
  if (s === "medication") return "medication";
  if (s === "general_appointment") return "general_appointment";
  return null;
};

/**
 * Etiqueta legible de fecha/hora de cita (America/Bogota).
 */
const formatAppointmentDateLabel = (appointment) => {
  if (!appointment?.date) {
    return "fecha programada";
  }

  const date =
    appointment.date instanceof Date
      ? appointment.date
      : new Date(appointment.date);

  if (Number.isNaN(date.getTime())) {
    return "fecha programada";
  }

  return formatSlotForUser(toDateKey(date), getDecimalHourInTimezone(date));
};

const formatAppointmentServiceLabel = (serviceType) => {
  const key = String(serviceType || "").trim().toLowerCase();
  return APPOINTMENT_SERVICE_LABELS[key] ?? serviceType ?? "Cita";
};

/**
 * Línea de lista para WhatsApp: 📅 Servicio — dd/MM/yyyy a las h:mm AM/PM
 */
const formatAppointmentListLine = (appointment) => {
  if (!appointment?.date) {
    return null;
  }

  const date =
    appointment.date instanceof Date
      ? appointment.date
      : new Date(appointment.date);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const serviceLabel = formatAppointmentServiceLabel(appointment.serviceType);
  const dateLabel = formatInTimeZone(date, TIMEZONE, "dd/MM/yyyy");
  const timeLabel = formatInTimeZone(date, TIMEZONE, "h:mm a");

  return `📅 ${appointment.petName || "Mascota"} · ${serviceLabel} — ${dateLabel} a las ${timeLabel}`;
};

/**
 * Próximas citas activas del usuario (pending/confirmed), máx. 3.
 */
const getUserAppointments = async (userId, { tenantId, limit = MAX_USER_APPOINTMENTS } = {}) => {
  const id = String(userId || "").trim();

  if (!id) {
    throw new Error("userId is required");
  }

  try {
    const appointments = await prisma.appointment.findMany({
      where: {
        userId: id,
        ...(tenantId ? { tenantId } : {}),
        status: { in: ACTIVE_APPOINTMENT_STATUSES },
        date: { gte: new Date() },
      },
      orderBy: { date: "asc" },
      take: Math.min(50, Math.max(1, limit)),
    });

    logger.info(
      `[AppointmentService] User appointments found: ${appointments.length}`
    );
    return appointments;
  } catch (error) {
    logger.error(
      "[AppointmentService] getUserAppointments error:",
      error.message
    );
    throw error;
  }
};

/**
 * Cancela exclusivamente la cita seleccionada y autorizada.
 * @returns {Promise<object|null>} Cita cancelada o null si no hay activas
 */
const cancelAppointment = async (userId, appointmentId, tenantId) => {
  const id = String(userId || "").trim();

  if (!id || !appointmentId || !tenantId) {
    throw new Error("userId, appointmentId and tenantId are required");
  }

  try {
    const appointment = await prisma.appointment.findFirst({
      where: {
        userId: id,
        id: appointmentId,
        tenantId,
        status: { in: ACTIVE_APPOINTMENT_STATUSES },
        date: { gte: new Date() },
      },
    });

    if (!appointment) {
      logger.info("[AppointmentService] No active appointment to cancel");
      return null;
    }

    async function cancel(client) {
      if (appointment.transportMode && appointment.transportMode !== 'none') {
        await client.$queryRaw`SELECT id FROM "Appointment" WHERE id = ${appointment.id} AND "tenantId" = ${tenantId} FOR UPDATE`;
        if (await client.appointment.count({ where: { tenantId, transportSharedWithId: appointment.id, status: { notIn: ['cancelled', 'no_show'] } } })) throw new (require('./grooming-transport.service').TransportError)('Este traslado cubre otras citas. El equipo debe reasignarlo antes de cancelar.');
      }
      return client.appointment.updateMany({
      where: { id: appointment.id, userId: id, tenantId, status: { in: ACTIVE_APPOINTMENT_STATUSES } },
      data: { status: "cancelled" },
      });
    }
    const changed = appointment.transportMode && appointment.transportMode !== 'none' ? await prisma.$transaction(cancel) : await cancel(prisma);
    if (!changed.count) return null;
    const cancelled = { ...appointment, status: "cancelled" };

    logger.info("[AppointmentService] Appointment cancelled:", cancelled.id);
    return cancelled;
  } catch (error) {
    logger.error("[AppointmentService] cancelAppointment error:", error.message);
    throw error;
  }
};

const createAppointment = async (data) => {
  const {
    userId, tenantId = null, petName, petType, serviceType, date, status = "confirmed",
    address = null, groomingBreed = null, groomingSize = null,
    petId: selectedPetId = null, serviceId = null, staffId = null, autoAssignGroomer = false,
  } = data || {};

  if (!userId || !petName || !petType || !serviceType || !date) {
    throw new Error(
      "userId, petName, petType, serviceType and date are required"
    );
  }

  try {
    const trimmedPetName = String(petName).trim();
    const trimmedPetType = String(petType).trim();

    let petId = selectedPetId;

    if (!petId) {
      try {
        const pet = await findPetByNameAndOwner(trimmedPetName, userId);
        if (pet?.id) {
          petId = pet.id;
        }
      } catch (lookupError) {
        logger.warn(
          "[AppointmentService] Pet lookup skipped:",
          lookupError.message
        );
      }
    }

    // La mascota se materializa solo al confirmar una cita válida. Antes se
    // creaba durante la extracción del LLM y podía quedar un registro falso
    // si el cliente abandonaba o corregía la conversación.
    if (!petId && typeof findOrCreatePet === "function") {
      const pet = await findOrCreatePet({
        name: trimmedPetName,
        type: trimmedPetType,
        ownerId: String(userId),
      });
      petId = pet.id;
    }

    const appointmentData = {
      userId: String(userId),
      petId,
      petName: trimmedPetName,
      petType: trimmedPetType,
      serviceType: String(serviceType).trim(),
      date: date instanceof Date ? date : new Date(date),
      status: String(status).trim(),
    };
    if (tenantId) appointmentData.tenantId = String(tenantId);
    if (serviceId) appointmentData.serviceId = String(serviceId);
    if (staffId) appointmentData.staffId = String(staffId);
    if (address) appointmentData.address = String(address).trim();
    if (address && mapToAvailabilityServiceType(serviceType) === SERVICE_TYPES.GROOMING) {
      appointmentData.transportMode = 'round_trip';
      appointmentData.transportAddress = String(address).trim();
    }
    if (groomingBreed) appointmentData.groomingBreed = String(groomingBreed).trim();
    if (groomingSize) appointmentData.groomingSize = String(groomingSize).trim();
    // Entregable 4.1 — A6: unidad real de reserva (bucket), no staffId.
    appointmentData.availabilityBucket = mapToAvailabilityServiceType(serviceType);

    let appointment;
    try {
      if (appointmentData.tenantId) {
        // El índice único protege el instante exacto. Un lock por bucket
        // hace atómica la comprobación de cruces al admitir inicios con minutos.
        const lockKey = `${appointmentData.tenantId}:${appointmentData.availabilityBucket}`;
        const slotMs = reservationSlotMinutes(appointmentData.availabilityBucket) * 60000;
        appointment = await prisma.$transaction(async (tx) => {
          if (data.requireActiveContact) {
            await lockContactArchive(tx, tenantId);
            const contact = await tx.pet.findFirst({
              where: { id: petId, tenantId, ownerId: userId, ...activePet },
              select: { id: true },
            });
            if (!contact) throw Object.assign(new Error("El cliente o la mascota está archivado."), { code: "ARCHIVED_CONTACT", status: 409 });
          }
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)::text AS locked`;
          const reservation = await reserveCapacity(tx, {
            tenantId, bucket: appointmentData.availabilityBucket, date: appointmentData.date, serviceId, staffId,
          });
          if (reservation) Object.assign(appointmentData, reservation);
          else {
            const assignedId = staffId || (autoAssignGroomer ? await require('./staff-scheduling.service').uniqueGroomer(tx, { tenantId, date: appointmentData.date, serviceId, serviceType }) : null);
            if (assignedId) {
              const { lockStaff, assertStaffAssignment } = require('./staff-scheduling.service');
              await lockStaff(tx, assignedId);
              const service = serviceId ? await tx.service.findFirst({ where: { id: serviceId, tenantId }, include: { category: true } }) : null;
              await assertStaffAssignment(tx, { staffId: assignedId, tenantId, date: appointmentData.date, service, serviceType });
              appointmentData.staffId = assignedId;
            }
            const conflict = await tx.appointment.findFirst({
              where: {
                tenantId: appointmentData.tenantId,
                availabilityBucket: appointmentData.availabilityBucket,
                status: { not: "cancelled" },
                date: {
                  gt: new Date(appointmentData.date.getTime() - slotMs),
                  lt: new Date(appointmentData.date.getTime() + slotMs),
                },
              },
              select: { id: true },
            });
            if (conflict) throw new SlotAlreadyBookedError({
              tenantId: appointmentData.tenantId,
              availabilityBucket: appointmentData.availabilityBucket,
              date: appointmentData.date,
            });
          }
          if (data.transport !== undefined) {
            const { pricingAppointment, prepareTransport } = require('./grooming-transport.service');
            if (data.transport?.sharedWithId) await tx.$queryRaw`SELECT id FROM "Appointment" WHERE id = ${data.transport.sharedWithId} AND "tenantId" = ${tenantId} FOR UPDATE`;
            const pricing = await pricingAppointment({ tenantId, petId, serviceId, date: appointmentData.date }, tx);
            const selection = await prepareTransport({ appointment: pricing, transport: data.transport, canConfirm: data.canConfirmTransport === true }, tx);
            Object.assign(appointmentData, selection.data);
          }
          return tx.appointment.create({ data: appointmentData });
        }, { maxWait: 15000, timeout: 15000 });
      } else {
        appointment = await prisma.appointment.create({ data: appointmentData });
      }
    } catch (createError) {
      if (isDuplicatePetAppointment(createError)) throw new DuplicatePetAppointmentError();
      const isSlotConflict =
        createError?.code === "P2002" &&
        (createError?.meta?.target?.includes?.(APPOINTMENT_CONFLICT_UNIQUE_CONSTRAINT) ||
          createError?.meta?.driverAdapterError?.cause?.originalMessage?.includes?.(
            APPOINTMENT_CONFLICT_UNIQUE_CONSTRAINT
          ));
      if (isSlotConflict) {
        logger.info(
          "[AppointmentService] Slot collision prevented by unique constraint:",
          appointmentData.tenantId,
          appointmentData.availabilityBucket,
          appointmentData.date
        );
        throw new SlotAlreadyBookedError({
          tenantId: appointmentData.tenantId ?? null,
          availabilityBucket: appointmentData.availabilityBucket,
          date: appointmentData.date,
        });
      }
      throw createError;
    }
    logger.info(
      `[AppointmentService] Appointment created (${TIMEZONE} → UTC stored)`
    );

    if (
      petId &&
      String(serviceType).trim().toLowerCase() === "grooming"
    ) {
      await resetGroomingReminderForPet(petId);
    }

    return appointment;
  } catch (error) {
    if (isDuplicatePetAppointment(error)) logger.info('[AppointmentService] Duplicate pet/service/day prevented');
    else logger.error("[AppointmentService] createAppointment error:", error.message);
    throw error;
  }
};

// Reprogramación: conserva identidad y cita original si el nuevo turno falla.
const rescheduleAppointment = async ({ userId, tenantId, appointmentId, date }) => {
  if (!userId || !tenantId || !appointmentId || !(date instanceof Date)) {
    throw new Error("Authorized appointment and replacement date are required");
  }
  const owned = { id: appointmentId, userId, tenantId, status: { in: ACTIVE_APPOINTMENT_STATUSES }, date: { gte: new Date() } };
  const original = await prisma.appointment.findFirst({ where: owned });
  if (!original) throw new Error("Appointment is no longer active");
  const bucket = mapToAvailabilityServiceType(original.serviceType);
  const available = await availabilityDb.isSlotAvailable({
    dateKey: toDateKey(date), hour: getDecimalHourInTimezone(date),
    serviceType: bucket, tenantId, excludeAppointmentId: appointmentId,
  });
  if (!available) throw new SlotAlreadyBookedError({ tenantId, availabilityBucket: bucket, date });
  const moved = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + ":" + bucket})::bigint)::text AS locked`;
    if (original.transportMode && original.transportMode !== 'none') await tx.$queryRaw`SELECT id FROM "Appointment" WHERE id = ${appointmentId} AND "tenantId" = ${tenantId} FOR UPDATE`;
    const current = await tx.appointment.findFirst({ where: owned });
    if (!current || new Date(current.date).getTime() !== new Date(original.date).getTime()) {
      throw new Error("Appointment changed; select it again");
    }
    const reservation = await reserveCapacity(tx, {
      tenantId, bucket, date, serviceId: current.serviceId, staffId: current.staffId, excludeAppointmentId: appointmentId,
    });
    if (!reservation) {
      if (current.staffId) {
        const { lockStaff, assertStaffAssignment } = require("./staff-scheduling.service");
        await lockStaff(tx, current.staffId);
        const service = current.serviceId ? await tx.service.findFirst({ where: { id: current.serviceId, tenantId }, include: { category: true } }) : null;
        await assertStaffAssignment(tx, { tenantId, staffId: current.staffId, date, service,
          serviceType: current.serviceType, appointmentId });
      }
      const slotMs = reservationSlotMinutes(bucket) * 60000;
      const conflict = await tx.appointment.findFirst({ where: {
        id: { not: appointmentId }, tenantId, availabilityBucket: bucket,
        status: { not: "cancelled" },
        date: { gt: new Date(date.getTime() - slotMs), lt: new Date(date.getTime() + slotMs) },
      }, select: { id: true } });
      if (conflict) throw new SlotAlreadyBookedError({ tenantId, availabilityBucket: bucket, date });
    }
    if (current.transportMode && current.transportMode !== 'none' && (current.transportSharedWithId || await tx.appointment.count({ where: { tenantId, transportSharedWithId: appointmentId, status: { notIn: ['cancelled', 'no_show'] } } }))) throw new (require('./grooming-transport.service').TransportError)('Revisa los traslados compartidos con el equipo antes de reprogramar.');
    return tx.appointment.update({ where: { ...owned, date: current.date }, data: { date, ...reservation,
      ...(current.transportMode && current.transportMode !== 'none' ? { transportPrice: null, transportPriceSource: null } : {}),
    } });
  }).catch(error => { if (isDuplicatePetAppointment(error)) throw new DuplicatePetAppointmentError(); throw error; });
  return moved;
};

const findAppointmentsByDate = async (date) => {
  try {
    let start;
    let end;

    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      ({ start, end } = dayBoundsInTimezone(date));
    } else {
      const key = toDateKey(date instanceof Date ? date : new Date(date));
      ({ start, end } = dayBoundsInTimezone(key));
    }

    return await prisma.appointment.findMany({
      where: {
        date: {
          gte: start,
          lte: end,
        },
      },
      orderBy: { date: "asc" },
    });
  } catch (error) {
    logger.error(
      "[AppointmentService] findAppointmentsByDate error:",
      error.message
    );
    throw error;
  }
};

const findAppointmentsByUser = async (userId) => {
  const id = String(userId || "").trim();

  if (!id) {
    throw new Error("userId is required");
  }

  try {
    return await prisma.appointment.findMany({
      where: { userId: id },
      orderBy: { date: "asc" },
    });
  } catch (error) {
    logger.error(
      "[AppointmentService] findAppointmentsByUser error:",
      error.message
    );
    throw error;
  }
};

/**
 * true si el slot ya no está disponible (ocupado u horario inválido).
 *
 * Entregable 6.2 (Fase 6) — Agenda Multi-Establecimiento: recibe `tenantId`
 * opcional, transportado hasta `isSlotAvailable` para que la verificación de
 * conflicto en la confirmación final use la misma fuente de verdad
 * (`Tenant.businessHours`) que el ofrecimiento inicial del horario — cierra
 * el bypass detectado por grep exhaustivo en la Macroetapa 3 (este era el
 * único consumidor de `isSlotAvailable` que no transportaba `tenantId`).
 * @returns {Promise<boolean>}
 */
const checkAppointmentConflict = async ({ date, serviceType, dateKey, hour, tenantId, serviceId, staffId, excludeAppointmentId }) => {
  if (!serviceType) {
    throw new Error("serviceType is required");
  }

  let key = dateKey != null ? toDateKey(dateKey) : null;
  let h = hour != null ? Number(hour) : null;

  if ((!key || !Number.isFinite(h)) && date) {
    const slotDate = date instanceof Date ? date : new Date(date);
    key = toDateKey(slotDate);
    h = getDecimalHourInTimezone(slotDate);
  }

  if (!key || !Number.isFinite(h)) {
    throw new Error("dateKey and hour (or date) are required");
  }

  try {
    const availabilityType = mapToAvailabilityServiceType(serviceType);
    const available = await availabilityDb.isSlotAvailable({
      dateKey: key,
      hour: h,
      serviceType: availabilityType,
      tenantId,
      ...(serviceId ? { serviceId } : {}), ...(staffId ? { staffId } : {}),
      ...(excludeAppointmentId ? { excludeAppointmentId } : {}),
    });

    if (!available) {
      logger.info("[AppointmentService] Conflict detected:", key, h, serviceType);
      return true;
    }

    return false;
  } catch (error) {
    logger.error(
      "[AppointmentService] checkAppointmentConflict error:",
      error.message
    );
    throw error;
  }
};

module.exports = {
  TIMEZONE,
  buildAppointmentDateTime,
  mapSessionServiceType,
  mapDbServiceTypeToSession,
  formatAppointmentDateLabel,
  formatAppointmentListLine,
  getUserAppointments,
  rescheduleAppointment,
  createAppointment,
  findAppointmentsByDate,
  findAppointmentsByUser,
  checkAppointmentConflict,
  cancelAppointment,
};
