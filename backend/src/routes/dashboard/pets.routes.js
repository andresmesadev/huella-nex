const express = require("express");
const router = express.Router();
const { activePet } = require("../../services/contact-archive.service");
const prisma = require("../../lib/prisma");
const { operationalPet } = require("../../services/dashboard-access.service");
const { updatePet } = require("../../services/pet.service");
const { buildPetTimeline } = require("../../services/pet-timeline.service");
const { changeServicePrice } = require("../../contexts/services");
const { ServiceNotFoundError, PriceRuleTargetNotFoundError, DuplicatePriceRuleError } = require("../../contexts/services/domain/errors");
const {
  createRecord,
  getRecordsByPet,
} = require("../../services/medical-record.service");
const {
  VALID_TYPES: VALID_ACTION_TYPES,
  listNextActions,
  createNextAction,
  updateNextAction,
  pendingActionsSummary,
} = require("../../services/next-action.service");

const VET_SERVICE_TYPES = ["vet", "consultation", "veterinary_consultation"];

const GROOMING_KEYWORDS = [
  "grooming",
  "bath",
  "baño",
  "peluquer",
  "corte",
  "spa",
  "deslanado",
  "colorimetría",
  "colorimetria",
  "antipulgas",
];

function validMoney(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 99999999.99 &&
    Math.abs(value * 100 - Math.round(value * 100)) <= 0.000001;
}

router.get("/pets/:id/prices", async (req, res) => {
  try {
    const pet = await prisma.pet.findFirst({
      where: req.tenant.tenantId ? { id: req.params.id, tenantId: req.tenant.tenantId } : { id: req.params.id },
      select: { id: true, tenantId: true },
    });
    if (!pet) return res.status(404).json({ error: "Mascota no encontrada" });

    const rules = await prisma.priceRule.findMany({
      where: { targetType: "pet", targetId: pet.id, active: true, service: { tenantId: pet.tenantId } },
      include: { service: { select: { id: true, name: true, active: true } } },
      orderBy: { createdAt: "asc" },
    });
    res.json(rules.filter((rule) => rule.service.active).map((rule) => ({
      serviceId: rule.service.id,
      serviceName: rule.service.name,
      price: Number(rule.price),
    })));
  } catch (error) {
    console.error("[Dashboard] Pet agreed prices error:", error);
    res.status(500).json({ error: "No se pudieron cargar las tarifas de la mascota." });
  }
});

const { resolveAppointmentTotal } = require('../../services/domain/price-resolver.service');
const groomingPriceFields = { id: true, defaultGroomingPrice: true, defaultGroomingWithTransportPrice: true, defaultGroomingTransportPrice: true, defaultGroomingTransportMode: true };
function petGroomingPrices(pet) {
  const price = resolveAppointmentTotal({ pet, serviceType: 'grooming', transportMode: ['pickup', 'delivery'].includes(pet.defaultGroomingTransportMode) ? pet.defaultGroomingTransportMode : 'round_trip' });
  return { id: pet.id, mode: pet.defaultGroomingTransportMode ?? null, center: price.servicePrice, transport: price.transportReferencePrice,
    previousTotal: price.transportReferencePrice == null && pet.defaultGroomingWithTransportPrice != null ? Number(pet.defaultGroomingWithTransportPrice) : null,
    quotedTotal: price.quotedTotalPrice };
}

router.get('/pets/:id/grooming-prices', async (req, res) => {
  try {
    const pet = await prisma.pet.findFirst({ where: { id: req.params.id, tenantId: req.tenant.tenantId }, select: groomingPriceFields });
    if (!pet) return res.status(404).json({ error: 'Mascota no encontrada.' });
    res.json(petGroomingPrices(pet));
  } catch { res.status(500).json({ error: 'No se pudieron cargar los precios.' }); }
});

router.put('/pets/:id/grooming-prices', async (req, res) => {
  try {
    const { center, transport } = req.body ?? {};
    const mode = req.body?.mode;
    if (mode !== undefined && mode !== null && !['none', 'round_trip', 'pickup', 'delivery'].includes(mode)) return res.status(400).json({ error: 'Selecciona una modalidad de llegada válida.' });
    if (center === undefined || transport === undefined || [center, transport].some(value => value !== null && !validMoney(value))) return res.status(400).json({ error: 'Indica valores válidos para servicio y domicilio. Vacío significa pendiente; 0 es gratuito.' });
    const current = await prisma.pet.findFirst({ where: { id: req.params.id, tenantId: req.tenant.tenantId }, select: groomingPriceFields });
    if (!current) return res.status(404).json({ error: 'Mascota no encontrada.' });
    if (petGroomingPrices(current).previousTotal != null && (center == null || transport == null)) return res.status(422).json({ error: 'Esta mascota tiene un total anterior sin desglose. Confirma servicio y domicilio antes de reemplazarlo.' });
    const data = { defaultGroomingPrice: center, defaultGroomingTransportPrice: transport, defaultGroomingWithTransportPrice: null, ...(mode !== undefined ? { defaultGroomingTransportMode: mode } : {}) };
    const prices = petGroomingPrices({ ...current, ...data });
    if (prices.quotedTotal != null && !validMoney(prices.quotedTotal)) return res.status(400).json({ error: 'El total de servicio y domicilio supera el importe permitido.' });
    const updated = await prisma.pet.updateMany({ where: { id: req.params.id, tenantId: req.tenant.tenantId }, data });
    if (!updated.count) return res.status(404).json({ error: 'Mascota no encontrada.' });
    res.json(prices);
  } catch { res.status(500).json({ error: 'No se pudieron guardar los precios.' }); }
});

router.patch("/pets/:id/prices/:serviceId", async (req, res) => {
  try {
    const price = req.body?.price;
    if (!validMoney(price)) return res.status(400).json({ error: "Ingresa un precio válido en pesos." });

    const pet = await prisma.pet.findFirst({
      where: req.tenant.tenantId ? { id: req.params.id, tenantId: req.tenant.tenantId } : { id: req.params.id },
      select: { id: true, tenantId: true },
    });
    if (!pet) return res.status(404).json({ error: "Mascota no encontrada" });

    const service = await prisma.service.findFirst({
      where: { id: req.params.serviceId, tenantId: pet.tenantId, active: true },
      select: { id: true },
    });
    if (!service) return res.status(404).json({ error: "Servicio no encontrado en este establecimiento" });

    await changeServicePrice({
      serviceId: req.params.serviceId,
      tenantId: pet.tenantId ?? null,
      target: { type: "pet", petId: pet.id },
      newPrice: price,
    });
    res.json({ serviceId: req.params.serviceId, price });
  } catch (error) {
    if (error instanceof ServiceNotFoundError || error instanceof PriceRuleTargetNotFoundError) {
      return res.status(404).json({ error: "Servicio o mascota no encontrado en este establecimiento." });
    }
    if (error instanceof DuplicatePriceRuleError) return res.status(409).json({ error: "La tarifa cambió. Actualiza la ficha e inténtalo de nuevo." });
    console.error("[Dashboard] Update pet agreed price error:", error);
    res.status(500).json({ error: "No se pudo actualizar la tarifa de la mascota." });
  }
});

router.get("/pets", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const tenantFilter = tenantId ? { tenantId } : {};

    const PAGE_SIZE = 50;
    const page   = Math.max(parseInt(req.query.page)  || 1, 1);
    const limit  = Math.min(parseInt(req.query.limit) || PAGE_SIZE, 200);
    const archived = req.query.status === "archived";
    if (archived && !req.access?.capabilities.administration) return res.status(403).json({ error: "Solo administración puede ver las fichas archivadas." });
    const archiveFilter = archived
      ? { OR: [{ archivedAt: { not: null } }, { owner: { archivedAt: { not: null } } }] }
      : activePet;
    const skip   = (page - 1) * limit;
    const search = req.query.search?.trim() ?? "";

    const searchFilter = search
      ? {
          OR: [
            { name:          { contains: search, mode: "insensitive" } },
            { breed:         { contains: search, mode: "insensitive" } },
            { owner: { name: { contains: search, mode: "insensitive" } } },
            { owner: { phone:{ contains: search } } },
          ],
        }
      : {};

    const where = { ...tenantFilter, ...archiveFilter, ...(search ? { AND: [searchFilter] } : {}) };

    const [total, pets] = await Promise.all([
      prisma.pet.count({ where }),
      prisma.pet.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ name: "asc" }, { createdAt: "asc" }],
        include: {
          owner: { select: { id: true, phone: true, name: true, address: true, neighborhood: true, archivedAt: true } },
          _count: { select: { medicalRecords: true, appointments: true } },
        },
      }),
    ]);

    const data = pets.map((pet) => req.access && !req.access.capabilities.clinical && !req.access.capabilities.administration ? operationalPet(pet) : ({
      id: pet.id,
      ownerArchived: Boolean(pet.owner.archivedAt),
      name: pet.name,
      type: pet.type,
      breed: pet.breed ?? null,
      gender: pet.gender ?? null,
      birthDate: pet.birthDate ?? null,
      weight: pet.weight ?? null,
      sterilized: pet.sterilized ?? null,
      notes: pet.notes ?? null,
      operationalAlerts: pet.operationalAlerts ?? null,
      owner: { id: pet.owner.id, phone: pet.owner.phone, name: pet.owner.name ?? null, address: pet.owner.address ?? null, neighborhood: pet.owner.neighborhood ?? null },
      _count: pet._count,
    }));

    res.json({ data, total, page, totalPages: Math.ceil(total / limit) });
  } catch (error) {
    console.error("[Dashboard] Pets error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Perfil individual para enlaces directos desde recordatorios y otras vistas.
router.get("/pets/:id", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const pet = await prisma.pet.findFirst({
      where: tenantId ? { id: req.params.id, tenantId } : { id: req.params.id },
      include: {
        owner: { select: { id: true, phone: true, name: true, address: true, neighborhood: true } },
        _count: { select: { medicalRecords: true, appointments: true } },
      },
    });
    if (!pet) return res.status(404).json({ error: "Pet not found" });
    if (req.access && !req.access.capabilities.clinical && !req.access.capabilities.administration) return res.json(operationalPet(pet));
    res.json({
      id: pet.id, name: pet.name, type: pet.type, breed: pet.breed ?? null,
      gender: pet.gender ?? null, birthDate: pet.birthDate ?? null,
      weight: pet.weight ?? null, sterilized: pet.sterilized ?? null,
      notes: pet.notes ?? null, operationalAlerts: pet.operationalAlerts ?? null, owner: pet.owner, _count: pet._count,
    });
  } catch (error) {
    console.error("[Dashboard] Pet detail error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

const VALID_PET_TYPES = ["dog", "cat", "other"];

// Crear mascota manualmente. El dueño se resuelve por teléfono dentro del
// tenant; si no existe, se crea (find-or-create), respetando el modelo en que
// los clientes están identificados por su número.
router.post("/pets", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const { name, type, ownerPhone, ownerName, breed, gender, weight, notes, operationalAlerts } = req.body ?? {};
    if (req.access && !req.access.capabilities.administration && notes) return res.status(403).json({ error: "Registra las observaciones de manejo en Alertas operativas; las notas clínicas requieren un profesional." });

    const cleanName = typeof name === "string" ? name.trim() : "";
    const cleanType = typeof type === "string" ? type.trim().toLowerCase() : "";
    const cleanPhone = typeof ownerPhone === "string" ? ownerPhone.replace(/\s+/g, "").trim() : "";

    if (!cleanName) return res.status(400).json({ error: "El nombre de la mascota es requerido" });
    if (!VALID_PET_TYPES.includes(cleanType)) {
      return res.status(400).json({ error: `Tipo inválido. Valores: ${VALID_PET_TYPES.join(", ")}` });
    }
    if (!cleanPhone) return res.status(400).json({ error: "El teléfono del dueño es requerido" });

    if (gender != null && !["", "male", "female"].includes(gender)) return res.status(400).json({ error: "Sexo inválido." });
    if (weight != null && (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0)) return res.status(400).json({ error: "El peso debe ser un número mayor o igual a cero." });
    if (weight != null && req.access && !req.access.capabilities.administration) return res.status(403).json({ error: "Tu perfil no puede registrar el peso." });

    // find-or-create del dueño (scoped al tenant)
    let owner = await prisma.user.findFirst({
      where: { phone: cleanPhone, ...(tenantId ? { tenantId } : {}) },
      select: { id: true, archivedAt: true },
    });

    if (owner?.archivedAt) return res.status(409).json({ error: "Restaura al propietario antes de registrar otra mascota." });
    if (!owner) {
      try {
        owner = await prisma.user.create({
          data: { phone: cleanPhone, tenantId: tenantId ?? null, name: ownerName?.trim() || null },
          select: { id: true },
        });
      } catch (error) {
        if (error.code === "P2002") {
          return res.status(409).json({ error: "Ese teléfono pertenece a otro cliente" });
        }
        throw error;
      }
    }

    const pet = await prisma.pet.create({
      data: {
        name: cleanName,
        type: cleanType,
        tenantId: tenantId ?? null,
        ownerId: owner.id,
        breed: breed?.trim() || null,
        gender: gender || null,
        weight: weight ?? null,
        notes: notes?.trim() || null,
        operationalAlerts: typeof operationalAlerts === "string" ? operationalAlerts.trim().slice(0, 2000) : null,
      },
      select: { id: true, name: true, type: true },
    });

    res.status(201).json(pet);
  } catch (error) {
    console.error("[Dashboard] Create pet error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/pets/:id/records", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;

    const pet = await prisma.pet.findFirst({
      where: tenantId ? { id, owner: { tenantId } } : { id },
      select: { id: true },
    });

    if (!pet) {
      return res.status(404).json({
        error: "Pet not found",
      });
    }

    const records = await prisma.medicalRecord.findMany({
      where: { petId: id },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      include: {
        staff: { select: { name: true } },
        createdByStaff: { select: { name: true } },
        updatedByStaff: { select: { name: true } },
      },
    });

    res.json(
      records.map((record) => ({
        id: record.id,
        version: record.version ?? 1,
        appointmentId: record.appointmentId,
        type: record.type,
        title: record.title,
        detail: record.detail,
        date: record.date,
        // Clinical fields (TAREA 10)
        staffId: record.staffId,
        staffName: record.staff?.name ?? null,
        createdByStaffName: record.createdByStaff?.name ?? null,
        updatedByStaffName: record.updatedByStaff?.name ?? null,
        reason: record.reason,
        findings: record.findings,
        diagnosis: record.diagnosis,
        treatment: record.treatment,
        recommendations: record.recommendations,
        weight: record.weight,
        nextControlAt: record.nextControlAt,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      }))
    );
  } catch (error) {
    console.error("[Dashboard] Pet records error:", error);

    res.status(500).json({
      error: "Internal server error",
    });
  }
});

router.get("/pets/:petId/records/:recordId/revisions", async (req, res) => {
  try {
    const { petId, recordId } = req.params;
    const { tenantId } = req.tenant;
    const record = await prisma.medicalRecord.findFirst({
      where: { id: recordId, petId, ...(tenantId ? { pet: { owner: { tenantId } } } : {}) },
      select: { id: true, version: true },
    });
    if (!record) return res.status(404).json({ error: "Registro no encontrado" });
    const revisions = await prisma.medicalRecordRevision.findMany({ where: { recordId: record.id }, orderBy: { version: "desc" } });
    res.json({ version: record.version, revisions });
  } catch (error) {
    console.error("[Dashboard] Clinical revisions error:", error.message);
    res.status(500).json({ error: "No se pudieron cargar las correcciones" });
  }
});

router.post("/pets/:id/records", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;
    const {
      type, title, detail, date,
      reason, findings, diagnosis, treatment, recommendations,
      weight, nextControlAt, staffId,
    } = req.body ?? {};

    // Fix post-auditoría de seguridad (2026-09-07, hallazgo F9): antes se
    // buscaba la mascota solo por id, sin tenant — cualquier usuario
    // autenticado podía crear registros médicos en la mascota de otro
    // establecimiento. Mismo criterio que el resto de este archivo.
    const pet = await prisma.pet.findFirst({
      where: tenantId ? { id, tenantId } : { id },
      select: { id: true },
    });

    if (!pet) {
      return res.status(404).json({ error: "Pet not found" });
    }

    if (staffId && tenantId) {
      const staff = await prisma.staff.findFirst({ where: { id: staffId, tenantId }, select: { id: true } });
      if (!staff) return res.status(400).json({ error: "Staff not found" });
    }

    const record = await createRecord(id, type || "note", title, detail, date, {
      reason: reason || null,
      findings: findings || null,
      diagnosis: diagnosis || null,
      treatment: treatment || null,
      recommendations: recommendations || null,
      weight: weight != null ? Number(weight) : null,
      nextControlAt: nextControlAt || null,
      staffId: staffId || null,
    });

    res.status(201).json({
      id: record.id,
      type: record.type,
      title: record.title,
      detail: record.detail,
      date: record.date,
      reason: record.reason,
      findings: record.findings,
      diagnosis: record.diagnosis,
      treatment: record.treatment,
      recommendations: record.recommendations,
      weight: record.weight,
      nextControlAt: record.nextControlAt,
      createdAt: record.createdAt,
    });
  } catch (error) {
    console.error("[Dashboard] Create pet record error:", error.message);

    if (
      error.message.includes("required") ||
      error.message.includes("must be one of") ||
      error.message.includes("Invalid date")
    ) {
      return res.status(400).json({
        error: error.message,
      });
    }

    res.status(500).json({
      error: "Internal server error",
    });
  }
});

router.patch("/pets/:petId/records/:recordId", async (req, res) => {
  try {
    const { petId, recordId } = req.params;
    const { tenantId } = req.tenant;
    const {
      title, detail, date,
      reason, findings, diagnosis, treatment, recommendations,
      weight, nextControlAt,
    } = req.body ?? {};

    // Fix post-auditoría de seguridad (2026-09-07, hallazgo F10): el guard
    // solo comparaba id+petId (ambos controlados por el atacante), sin
    // tenant — permitía editar registros médicos de otro establecimiento.
    const existing = await prisma.medicalRecord.findFirst({
      where: { id: recordId, petId, ...(tenantId ? { pet: { tenantId } } : {}) },
      select: { id: true, appointmentId: true },
    });
    if (!existing) return res.status(404).json({ error: "Record not found" });
    if (existing.appointmentId) return res.status(409).json({ error: "Edita este registro desde Consultas veterinarias para conservar sus versiones y el motivo de corrección." });

    const normalizeDate = (d) => {
      if (!d) return null;
      const parsed = new Date(d);
      return isNaN(parsed.getTime()) ? null : parsed;
    };

    const updated = await prisma.medicalRecord.update({
      where: { id: recordId },
      data: {
        ...(title != null && { title: String(title).trim() }),
        ...(detail !== undefined && { detail: detail ? String(detail).trim() : null }),
        ...(date !== undefined && { date: normalizeDate(date) }),
        ...(reason !== undefined && { reason: reason ? String(reason).trim() : null }),
        ...(findings !== undefined && { findings: findings ? String(findings).trim() : null }),
        ...(diagnosis !== undefined && { diagnosis: diagnosis ? String(diagnosis).trim() : null }),
        ...(treatment !== undefined && { treatment: treatment ? String(treatment).trim() : null }),
        ...(recommendations !== undefined && { recommendations: recommendations ? String(recommendations).trim() : null }),
        ...(weight !== undefined && { weight: weight != null ? Number(weight) : null }),
        ...(nextControlAt !== undefined && { nextControlAt: normalizeDate(nextControlAt) }),
      },
    });

    res.json(updated);
  } catch (error) {
    console.error("[Dashboard] Patch record error:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Dismiss a nextControl reminder from the opportunities view
router.patch("/medical-records/:id/dismiss", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;

    // Verificar que el registro pertenece al tenant antes de modificarlo
    const existing = await prisma.medicalRecord.findFirst({
      where: {
        id,
        ...(tenantId ? { pet: { owner: { tenantId } } } : {}),
      },
      select: { id: true },
    });

    if (!existing) {
      return res.status(404).json({ error: "Registro no encontrado" });
    }

    const updated = await prisma.medicalRecord.update({
      where: { id },
      data: { reminderSent: true },
    });
    res.json(updated);
  } catch (error) {
    console.error("[Dashboard] Dismiss record error:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/pets/:petId/records/:recordId", async (req, res) => {
  try {
    const { petId, recordId } = req.params;
    const { tenantId } = req.tenant;
    // Fix post-auditoría de seguridad (2026-09-07, hallazgo F11): mismo
    // defecto que el PATCH hermano — sin tenant, cualquier usuario podía
    // borrar registros médicos de otro establecimiento.
    const existing = await prisma.medicalRecord.findFirst({
      where: { id: recordId, petId, ...(tenantId ? { pet: { tenantId } } : {}) },
      select: { id: true, appointmentId: true },
    });
    if (!existing) return res.status(404).json({ error: "Record not found" });
    if (existing.appointmentId) return res.status(409).json({ error: "Las consultas vinculadas a una cita se conservan en la historia. Corrige el registro desde Consultas veterinarias." });
    await prisma.medicalRecord.delete({ where: { id: recordId } });
    await prisma.petNextAction.deleteMany({ where: { sourceRecordId: recordId } });
    res.json({ ok: true });
  } catch (error) {
    console.error("[Dashboard] Delete record error:", error.message);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ────────────────────────────────────────────────────────────
// Unified pet timeline (TAREA 11)
// ────────────────────────────────────────────────────────────

router.get("/pets/:id/timeline", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;

    const pet = await prisma.pet.findFirst({
      where: tenantId ? { id, tenantId } : { id },
      select: { id: true },
    });
    if (!pet) return res.status(404).json({ error: "Pet not found" });

    const { items, nextActions } = await buildPetTimeline(id, tenantId);
    res.json({ items, nextActions });
  } catch (error) {
    console.error("[Dashboard] Pet timeline error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /pets/:id/report — ficha clínica completa para exportar como PDF
// Retorna: datos de la mascota + dueño + timeline completa + próximas acciones
router.get("/pets/:id/report", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;

    const pet = await prisma.pet.findFirst({
      where: tenantId ? { id, tenantId } : { id },
      include: {
        owner: { select: { id: true, name: true, phone: true, email: true, address: true } },
        tenant: { select: { name: true, contactPhone: true, email: true, address: true, logoUrl: true } },
      },
    });
    if (!pet) return res.status(404).json({ error: "Pet not found" });

    // Misma fuente de verdad que GET /pets/:id/timeline → el PDF nunca diverge.
    const { items, nextActions } = await buildPetTimeline(id, tenantId);

    // Historial de peso (solo entradas con peso registrado)
    const weightHistory = items
      .filter((i) => i.weight != null)
      .map((i) => ({ date: i.date, weight: i.weight, title: i.title }))
      .reverse(); // cronológico asc

    res.json({
      pet: {
        id: pet.id,
        name: pet.name,
        type: pet.type,
        breed: pet.breed,
        gender: pet.gender,
        birthDate: pet.birthDate,
        weight: pet.weight,
        sterilized: pet.sterilized,
        notes: pet.notes,
        createdAt: pet.createdAt,
      },
      owner: pet.owner,
      tenant: pet.tenant,
      timeline: { items, nextActions },
      weightHistory,
    });
  } catch (error) {
    console.error("[Dashboard] Pet report error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/pets/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;
    const { name, type, breed, gender, birthDate, weight, sterilized, notes, operationalAlerts } = req.body ?? {};
    if (req.access && !req.access.capabilities.administration && Object.keys(req.body ?? {}).some(k => !["name", "breed", "gender", "birthDate", "operationalAlerts"].includes(k))) return res.status(403).json({ error: "Tu perfil puede editar los datos básicos y las alertas operativas." });
    const cleanType = typeof type === "string" ? type.trim().toLowerCase() : "";
    if (type !== undefined && !VALID_PET_TYPES.includes(cleanType)) {
      return res.status(400).json({ error: "Selecciona una especie válida: Perro, Gato u Otro." });
    }

    // Fix post-auditoría de seguridad (2026-09-07, hallazgo F12): esta ruta
    // no verificaba ownership en absoluto (a diferencia de DELETE /pets/:id,
    // unas líneas más abajo, que sí lo hace) — cualquier usuario autenticado
    // podía editar la mascota de otro establecimiento.
    const existing = await prisma.pet.findFirst({ where: tenantId ? { id, tenantId } : { id } });
    if (!existing) return res.status(404).json({ error: "Pet not found" });

    let updated = await updatePet(id, { name, type: type === undefined ? undefined : cleanType, breed, gender, birthDate, weight, sterilized, notes }, tenantId);
    if (operationalAlerts !== undefined) updated = await prisma.pet.update({ where: { id }, data: { operationalAlerts: typeof operationalAlerts === "string" ? operationalAlerts.trim().slice(0, 2000) : null } });
    if (req.access && !req.access.capabilities.administration) return res.json(operationalPet(updated));
    res.json({
      id: updated.id,
      type: updated.type,
      breed: updated.breed,
      gender: updated.gender,
      birthDate: updated.birthDate,
      weight: updated.weight,
      sterilized: updated.sterilized,
      notes: updated.notes,
    });
  } catch (error) {
    console.error("[Dashboard] Update pet error:", error);
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Pet not found" });
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

// ────────────────────────────────────────────────────────────
// Next actions — TAREA 12
// ────────────────────────────────────────────────────────────

router.get("/next-actions/summary", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const summary = await pendingActionsSummary(tenantId);
    res.json(summary);
  } catch (error) {
    console.error("[Dashboard] Next actions summary error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Lista de recordatorios próximos (acciones pendientes) para el Inicio.
router.get("/next-actions/upcoming", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const limit = Math.min(parseInt(req.query.limit ?? "6") || 6, 50);

    const actions = await prisma.petNextAction.findMany({
      where: { ...(tenantId ? { tenantId } : {}), status: "pending" },
      orderBy: { dueAt: "asc" },
      take: limit,
      include: { pet: { select: { name: true, type: true } } },
    });

    res.json(
      actions.map((a) => ({
        id: a.id,
        petId: a.petId,
        type: a.type,
        notes: a.notes ?? null,
        dueAt: a.dueAt.toISOString(),
        petName: a.pet?.name ?? "Mascota",
        petType: a.pet?.type ?? null,
      }))
    );
  } catch (error) {
    console.error("[Dashboard] Upcoming next actions error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/pets/:id/next-actions", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;
    const includeAll = req.query.all === "true";

    const pet = await prisma.pet.findFirst({
      where: tenantId ? { id, tenantId } : { id },
      select: { id: true },
    });
    if (!pet) return res.status(404).json({ error: "Pet not found" });

    const actions = await listNextActions(id, tenantId, { includeAll });
    res.json(actions);
  } catch (error) {
    console.error("[Dashboard] List next actions error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/pets/:id/next-actions", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;
    const { type, notes, dueAt, sourceAppointmentId } = req.body ?? {};

    const pet = await prisma.pet.findFirst({
      where: tenantId ? { id, tenantId } : { id },
      select: { id: true },
    });
    if (!pet) return res.status(404).json({ error: "Pet not found" });

    if (!dueAt) return res.status(400).json({ error: "dueAt es requerido" });
    if (!VALID_ACTION_TYPES.includes(type)) {
      return res.status(400).json({ error: `Tipo inválido. Valores: ${VALID_ACTION_TYPES.join(", ")}` });
    }
    if (sourceAppointmentId != null && typeof sourceAppointmentId !== "string") {
      return res.status(400).json({ error: "La cita de origen no es válida." });
    }
    if (req.actor?.type === "vet" && !sourceAppointmentId) {
      return res.status(422).json({ error: "La acción clínica debe vincularse a una consulta" });
    }

    if (sourceAppointmentId) {
      const appointment = await prisma.appointment.findFirst({
        where: {
          id: sourceAppointmentId,
          petId: id,
          ...(tenantId ? { tenantId } : {}),
        },
        select: { id: true, staffId: true, status: true, serviceType: true, service: { select: { category: { select: { name: true } } } } },
      });
      if (!appointment) return res.status(422).json({ error: "La cita no corresponde a esta mascota." });
      if (req.actor?.type === "vet") {
        const isClinical = appointment.service?.category?.name === "veterinary" || (appointment.serviceType && VET_SERVICE_TYPES.includes(appointment.serviceType.toLowerCase()));
        if (appointment.staffId !== req.actor.staffId || !isClinical || !["in_progress", "completed"].includes(appointment.status)) {
          return res.status(403).json({ error: "Esta acción corresponde a otra atención" });
        }
      }
    }

    const action = await createNextAction({ petId: id, tenantId, type, notes, dueAt, sourceAppointmentId: sourceAppointmentId || null });
    res.status(201).json(action);
  } catch (error) {
    console.error("[Dashboard] Create next action error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/next-actions/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;
    const { status, notes, dueAt } = req.body ?? {};

    if (req.actor?.type === "vet") {
      if (status !== "dismissed" || notes !== undefined || dueAt !== undefined) {
        return res.status(403).json({ error: "El profesional solo puede descartar acciones de su consulta" });
      }
      const action = await prisma.petNextAction.findFirst({
        where: { id, tenantId },
        select: { sourceAppointmentId: true, sourceRecordId: true },
      });
      if (!action) return res.status(404).json({ error: "Acción no encontrada" });
      let appointmentId = action.sourceAppointmentId;
      if (!appointmentId && action.sourceRecordId) {
        const record = await prisma.medicalRecord.findUnique({ where: { id: action.sourceRecordId }, select: { appointmentId: true } });
        appointmentId = record?.appointmentId ?? null;
      }
      if (!appointmentId) return res.status(403).json({ error: "Esta acción no pertenece a una consulta" });
      const appointment = await prisma.appointment.findFirst({ where: { id: appointmentId, tenantId, staffId: req.actor.staffId }, select: { id: true } });
      if (!appointment) return res.status(403).json({ error: "Esta acción corresponde a otro profesional" });
    }

    const updated = await updateNextAction(id, tenantId, { status, notes, dueAt });
    if (!updated) return res.status(404).json({ error: "Not found" });
    res.json(updated);
  } catch (error) {
    console.error("[Dashboard] Update next action error:", error.message);
    if (error.message.includes("inválido")) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/pets/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { tenantId } = req.tenant;
    const where = tenantId ? { id, tenantId } : { id };
    const existing = await prisma.pet.findFirst({ where });
    if (!existing) return res.status(404).json({ error: "Mascota no encontrada" });
    await prisma.pet.delete({ where: { id } });
    res.json({ ok: true });
  } catch (error) {
    console.error("[Dashboard] Delete pet error:", error);
    if (error.code === "P2025") return res.status(404).json({ error: "No encontrado" });
    res.status(500).json({ error: "Internal server error" });
  }
});

module.exports = router;
