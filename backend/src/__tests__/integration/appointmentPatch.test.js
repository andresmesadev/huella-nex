const express = require("express");
// These adapter tests isolate business behavior; access policy has its own matrix.
jest.mock("../../services/business-config.service", () => ({ ...jest.requireActual("../../services/business-config.service"), getActiveModules: jest.fn().mockResolvedValue(["veterinary", "grooming", "retail"]) }));
const request = require("supertest");

// Mock prisma before requiring routes
jest.mock("../../lib/prisma", () => {
  const client = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    appointment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    staff: {
      findFirst: jest.fn(),
    },
    service: {
      findFirst: jest.fn(),
    },
    transaction: {
      create: jest.fn(),
      findFirst: jest.fn(),
    },
    commission: {
      create: jest.fn(),
    },
    eventType: {
      findUnique: jest.fn(),
    },
    domainEvent: {
      create: jest.fn(),
    },
    automationRule: { findMany: jest.fn().mockResolvedValue([]) },
    eventDelivery: { create: jest.fn().mockImplementation(async ({ data }) => ({ id: 'delivery-1', ...data })) },
  };
  // Unidad de Trabajo del Entregable Puente: el fake ejecuta el callback con
  // el mismo cliente como tx (suficiente para verificar el flujo).
  client.$transaction = jest.fn(async (fn) => fn(client));
  return client;
});

const prisma = require("../../lib/prisma");
const dashboardRoutes = require("../../routes/dashboard.routes");

function buildApp(tenant, actor) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.tenant = tenant;
    req.actor = actor;
    next();
  });
  app.use("/api/dashboard", dashboardRoutes);
  return app;
}

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

const BASE_APPT = {
  id: "appt-1",
  tenantId: TENANT_A,
  status: "pending",
  petName: "Luna",
  petType: "dog",
  serviceType: "vet",
  serviceId: null,
  staffId: null,
  date: new Date("2099-06-17T14:00:00Z"),
  finalPrice: null,
  startedAt: null,
  endedAt: null,
  user: { phone: "573001111111", name: "Carlos" },
  pet: { name: "Luna", type: "dog" },
  service: null,
  staff: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  require("../../services/business-config.service").getActiveModules.mockResolvedValue(["veterinary", "grooming", "retail"]);
  let conditionalData = {};
  prisma.appointment.updateMany.mockImplementation(async ({ data }) => {
    conditionalData = data;
    return { count: 1 };
  });
  prisma.appointment.findUnique.mockImplementation(async () => ({ ...BASE_APPT, ...conditionalData }));
  // Default: update echoes the input
  prisma.appointment.update.mockImplementation(async ({ data }) => ({
    ...BASE_APPT,
    ...data,
  }));
});

describe("PATCH /api/dashboard/appointments/:id — ownership", () => {
  test("returns 404 when appointment belongs to a different tenant", async () => {
    prisma.appointment.findFirst.mockResolvedValue(null); // not found for tenant B

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_B });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: "confirmed" });

    expect(res.status).toBe(404);
  });

  test("returns 200 when appointment belongs to the requesting tenant", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: "confirmed" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("confirmed");
  });

  test("super admin (null tenantId) can update any appointment", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT });

    const app = buildApp({ isSuperAdmin: true, tenantId: null });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: "confirmed" });

    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/dashboard/appointments/:id — status transitions", () => {
  function appWithAppt(currentStatus) {
    prisma.appointment.findFirst.mockResolvedValue({
      ...BASE_APPT,
      status: currentStatus,
    });
    prisma.appointment.update.mockImplementation(async ({ data }) => ({
      ...BASE_APPT,
      status: currentStatus,
      ...data,
    }));
    return buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
  }

  test.each([
    ["pending", "confirmed"],
    ["pending", "cancelled"],
    ["confirmed", "arrived"],
    ["confirmed", "cancelled"],
    ["arrived", "in_progress"],
    ["arrived", "no_show"],
  ])("allows %s → %s", async (from, to) => {
    const res = await request(appWithAppt(from))
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: to });

    expect(res.status).toBe(200);
  });

  test.each([
    ["confirmed", "pending"],
    ["arrived", "confirmed"],
    ["in_progress", "arrived"],
    ["completed", "in_progress"],
    ["cancelled", "pending"],
    ["no_show", "confirmed"],
    ["confirmed", "in_progress"],
  ])("rejects %s → %s with 422", async (from, to) => {
    const res = await request(appWithAppt(from))
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: to });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/Transición no permitida/);
  });

  test("rejects unknown status with 400", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT });
    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: "done" });

    expect(res.status).toBe(400);
  });

  test("rejects recording a late arrival after the 30 minute grace period", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, status: "confirmed", date: new Date("2026-09-28T14:00:00Z") });
    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });

    const res = await request(app).patch("/api/dashboard/appointments/appt-1").send({ status: "arrived" });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/30 minutos/);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  test("does not restore a confirmed appointment if the no-show sweep wins the race", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, status: "confirmed" });
    prisma.appointment.updateMany.mockResolvedValue({ count: 0 });
    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });

    const res = await request(app).patch("/api/dashboard/appointments/appt-1").send({ status: "arrived" });

    expect(res.status).toBe(409);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/dashboard/appointments/:id — auto timestamps", () => {
  test("sets startedAt when transitioning to in_progress", async () => {
    prisma.appointment.findFirst.mockResolvedValue({
      ...BASE_APPT,
      status: "arrived",
    });
    let capturedData;
    prisma.appointment.update.mockImplementation(async ({ data }) => {
      capturedData = data;
      return { ...BASE_APPT, status: "in_progress", ...data };
    });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: "in_progress" });

    expect(res.status).toBe(200);
    expect(capturedData.startedAt).toBeInstanceOf(Date);
    expect(capturedData.endedAt).toBeUndefined();
  });

  // Entregable Puente: la transición a "completed" ya no vive en el PATCH.
  test("PATCH with status=completed is rejected with 422 pointing to the new command", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, status: "in_progress" });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ status: "completed" });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/complete/);
  });
});

// ── Entregable Puente — POST /appointments/:id/complete ─────────────────────
// Camino real HTTP → caso de uso → persistencia (criterio M8): la transición,
// el cobro de sistema (Finanzas) y la comisión (Staff) en la misma transacción.
describe("POST /api/dashboard/appointments/:id/complete", () => {
  test("completes the appointment, sets endedAt and records the system charge", async () => {
    const appt = { ...BASE_APPT, status: "in_progress", finalPrice: 50000 };
    prisma.appointment.findFirst.mockResolvedValue(appt);
    let capturedData;
    prisma.appointment.update.mockImplementation(async ({ data }) => {
      capturedData = data;
      return { ...appt, ...data };
    });
    prisma.appointment.findUnique.mockResolvedValue({ ...appt, status: "completed", endedAt: new Date() });
    let chargeData;
    prisma.transaction.create.mockImplementation(async ({ data }) => {
      chargeData = data;
      return { id: "tx-1", ...data };
    });
    // Entregable 3.0: CitaCompletada debe existir y estar activo en el
    // Catálogo (Invariante 2) para que la certificación no revierta la transacción.
    prisma.eventType.findUnique.mockResolvedValue({ id: "et-1", name: "CitaCompletada", active: true });
    prisma.domainEvent.create.mockImplementation(async ({ data }) => ({ id: "de-1", createdAt: new Date(), ...data }));

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app).post("/api/dashboard/appointments/appt-1/complete").send({});

    expect(res.status).toBe(200);
    expect(capturedData.status).toBe("completed");
    expect(capturedData.finalPrice).toBe(50000);
    expect(capturedData.endedAt).toBeInstanceOf(Date);
    // ADR 007-D1: el cobro de sistema es el ingreso oficial del servicio.
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(chargeData.origin).toBe("system_appointment_completed");
    expect(chargeData.total).toBe(50000);
    expect(chargeData.appointmentId).toBe("appt-1");
    expect(prisma.automationRule.findMany).toHaveBeenCalled();
    // Sin staff/servicio asignados no se genera comisión (precondición del reactivo).
    expect(prisma.commission.create).not.toHaveBeenCalled();
  });

  test("grooming rejects completion without a resolved price (ADR 030)", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, serviceType: 'grooming', status: "in_progress", finalPrice: null });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app).post("/api/dashboard/appointments/appt-1/complete").send({});

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/valor.*peluquería/);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
  });

  test('a vaccination can complete before Caja values it, without a charge or commission', async () => {
    const visit = { ...BASE_APPT, status: 'in_progress', serviceType: 'vet', service: { name: 'Vacunación', category: { name: 'other' }, basePrice: null } };
    prisma.appointment.findFirst.mockResolvedValue(visit);
    prisma.appointment.findUnique.mockResolvedValue({ ...visit, status: 'completed' });
    prisma.eventType.findUnique.mockResolvedValue({ id: 'et-1', name: 'CitaCompletada', active: true });
    prisma.domainEvent.create.mockImplementation(async ({ data }) => ({ id: 'de-1', createdAt: new Date(), ...data }));
    const res = await request(buildApp({ isSuperAdmin: false, tenantId: TENANT_A })).post('/api/dashboard/appointments/appt-1/complete').send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'completed', finalPrice: null, payment: { status: 'pending', transactionId: null } });
    expect(prisma.transaction.create).not.toHaveBeenCalled(); expect(prisma.commission.create).not.toHaveBeenCalled();
  });

  test("rejects completion from a non-completable status", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, status: "pending", finalPrice: 50000 });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app).post("/api/dashboard/appointments/appt-1/complete").send({});

    expect(res.status).toBe(422);
    expect(prisma.transaction.create).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/dashboard/appointments/:id — staff/service tenant isolation", () => {
  beforeEach(() => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT });
  });

  test("rejects staffId from different tenant (findFirst returns null)", async () => {
    prisma.staff.findFirst.mockResolvedValue(null);

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ staffId: "staff-other-tenant" });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/Profesional/);
  });

  test("accepts staffId that belongs to same tenant", async () => {
    prisma.staff.findFirst.mockResolvedValue({ id: "staff-1", tenantId: TENANT_A, name: "Dr. Mesa", role: "vet", active: true, availability: null, availabilities: [], capabilities: [] });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ staffId: "staff-1" });

    expect(res.status).toBe(200);
  });

  test("rejects serviceId from different tenant", async () => {
    prisma.service.findFirst.mockResolvedValue(null);

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ serviceId: "svc-other" });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/Servicio/);
  });

  test("accepts serviceId that belongs to same tenant", async () => {
    prisma.service.findFirst.mockResolvedValue({
      id: "svc-1",
      tenantId: TENANT_A,
      name: "Consulta general",
      basePrice: null,
    });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ serviceId: "svc-1" });

    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/dashboard/appointments/:id — closed service integrity", () => {
  const originalService = { id: "svc-original", tenantId: TENANT_A, name: "Consulta original", category: { name: "veterinary" } };
  const replacementService = { id: "svc-grooming", tenantId: TENANT_A, name: "Baño", basePrice: 65000, category: { name: "grooming" } };
  const original = { ...BASE_APPT, serviceId: originalService.id, service: originalService, status: "completed", finalPrice: null };
  const tenant = { isSuperAdmin: false, tenantId: TENANT_A };
  const receptionist = { type: "receptionist", staffId: "reception-1" };

  beforeEach(() => {
    prisma.appointment.findFirst.mockResolvedValue({ ...original });
    prisma.service.findFirst.mockResolvedValue(replacementService);
  });

  const closedCases = ["completed", "cancelled", "no_show"].flatMap(status =>
    ["receptionist", "admin"].flatMap(role =>
      ["svc-grooming", "svc-original", null, "", false, 0].map(serviceId => [status, role, serviceId])
    )
  );
  test.each(closedCases)("rejects service input for %s as %s: %p", async (status, role, serviceId) => {
    const appointment = { ...original, status };
    prisma.appointment.findFirst.mockResolvedValue(appointment);
    const response = await request(buildApp(tenant, { ...receptionist, type: role }))
      .patch("/api/dashboard/appointments/appt-1").send({ serviceId });
    expect(response.status).toBe(422);
    expect(response.body.error).toBe("No se puede cambiar el servicio de una cita cerrada.");
    expect(prisma.service.findFirst).not.toHaveBeenCalled();
    expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
    expect(prisma.appointment.update).not.toHaveBeenCalled();
    expect(appointment.serviceId).toBe(originalService.id);
    if (status === "completed") {
      expect(require("../../services/domain/price-resolver.service").isDeferredAppointmentPrice(appointment)).toBe(true);
    }
  });

  test.each(["pending", "confirmed", "arrived", "in_progress"].flatMap(status =>
    ["svc-grooming", null].map(serviceId => [status, serviceId])
  ))("preserves open %s service assignment or clear: %p", async (status, serviceId) => {
    prisma.appointment.findFirst.mockResolvedValue({ ...original, status });
    const response = await request(buildApp(tenant, receptionist))
      .patch("/api/dashboard/appointments/appt-1").send({ serviceId });
    expect(response.status).toBe(200);
    expect(prisma.appointment.updateMany).toHaveBeenCalledWith({
      where: { id: original.id, tenantId: TENANT_A, status, staffId: null, serviceId: originalService.id, date: original.date },
      data: { serviceId },
    });
  });

  test("preserves the foreign-service rejection for an open appointment", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...original, status: "confirmed" });
    prisma.service.findFirst.mockResolvedValue(null);
    const response = await request(buildApp(tenant, receptionist))
      .patch("/api/dashboard/appointments/appt-1").send({ serviceId: "foreign" });
    expect(response.status).toBe(404);
    expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
  });

  test("preserves disabled-module rejection for an open appointment", async () => {
    require("../../services/business-config.service").getActiveModules.mockResolvedValue(["veterinary"]);
    prisma.appointment.findFirst.mockResolvedValue({ ...original, status: "confirmed" });
    const response = await request(buildApp(tenant, receptionist))
      .patch("/api/dashboard/appointments/appt-1").send({ serviceId: replacementService.id });
    expect(response.status).toBe(403);
    expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
  });

  test("conflicts if the appointment closes after the initial read", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...original, status: "confirmed" });
    prisma.appointment.updateMany.mockResolvedValue({ count: 0 });
    const response = await request(buildApp(tenant, receptionist))
      .patch("/api/dashboard/appointments/appt-1").send({ serviceId: replacementService.id });
    expect(response.status).toBe(409);
    expect(prisma.appointment.updateMany.mock.calls[0][0].where).toMatchObject({ status: "confirmed", serviceId: originalService.id, staffId: null });
    expect(prisma.appointment.findUnique).not.toHaveBeenCalled();
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/dashboard/appointments/:id — price resolver contract", () => {
  test("explicit finalPrice (manual override) is stored in the appointment", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT });
    let capturedData;
    prisma.appointment.update.mockImplementation(async ({ data }) => {
      capturedData = data;
      return { ...BASE_APPT, ...data };
    });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ finalPrice: 85000 });

    expect(capturedData.finalPrice).toBe(85000);
  });

  test("assigning a service does NOT store basePrice in finalPrice (resolver handles it at display time)", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, finalPrice: null });
    prisma.service.findFirst.mockResolvedValue({
      id: "svc-1",
      tenantId: TENANT_A,
      name: "Baño completo",
      basePrice: 60000,
    });
    let capturedData;
    prisma.appointment.updateMany.mockImplementation(async ({ data }) => {
      capturedData = data;
      return { count: 1 };
    });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const response = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ serviceId: "svc-1" }); // no explicit finalPrice

    // finalPrice must NOT be auto-populated; price-resolver resolves it from basePrice at display time
    expect(response.status).toBe(200);
    expect(capturedData.finalPrice).toBeUndefined();
  });

  test("explicit null clears an existing manual override", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, finalPrice: 75000 });
    let capturedData;
    prisma.appointment.update.mockImplementation(async ({ data }) => {
      capturedData = data;
      return { ...BASE_APPT, finalPrice: null, ...data };
    });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ finalPrice: null });

    expect(capturedData.finalPrice).toBeNull();
  });

  test.each([-1, "", "45000", 100000000, 1.999])("rejects invalid appointment price %p", async (finalPrice) => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, status: "confirmed" });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ finalPrice });

    expect(res.status).toBe(400);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  test("does not change a completed appointment price after its charge was recorded", async () => {
    prisma.appointment.findFirst.mockResolvedValue({ ...BASE_APPT, status: "completed", finalPrice: 60000 });

    const app = buildApp({ isSuperAdmin: false, tenantId: TENANT_A });
    const res = await request(app)
      .patch("/api/dashboard/appointments/appt-1")
      .send({ finalPrice: 85000 });

    expect(res.status).toBe(422);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });
});
