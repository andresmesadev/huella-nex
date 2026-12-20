// ADR 036. Invoke with NODE_ENV=test and AGENDA_CAPACITY_TEST_DATABASE_URL
// pointing to a migrated disposable database. The administration CI job runs
// this file in its own PostgreSQL service alongside the other *-postgres tests.
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { randomUUID } = require('node:crypto');

const isolated = process.env.AGENDA_CAPACITY_TEST_DATABASE_URL ||
  (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_JOB === 'administration-postgres'
    ? process.env.DATABASE_URL : undefined);
assert(isolated && process.env.NODE_ENV === 'test', 'Explicit disposable agenda test database required');
const url = new URL(isolated);
assert(['postgres:', 'postgresql:'].includes(url.protocol) &&
  ['127.0.0.1', 'localhost'].includes(url.hostname) &&
  /^\/(mateos_dev|agenda_test)$/.test(url.pathname) &&
  [...url.searchParams.keys()].every(k => k === 'connection_limit'), 'Local agenda test databases only');
process.env.DATABASE_URL = isolated;
process.env.OPENAI_API_KEY = 'test-only';
const db = require('../backend/src/lib/prisma');
const express = require('../backend/node_modules/express');
const request = require('../backend/node_modules/supertest');
const { createAppointment, rescheduleAppointment, cancelAppointment } = require('../backend/src/services/appointment.service');
const { SlotAlreadyBookedError } = require('../backend/src/services/errors/slot-already-booked.error');
const { listAvailableSlotsForDate, findNextAvailableGroomingSlot } = require('../backend/src/services/availability-db.service');
const { generateSessionToken, hashSecret } = require('../backend/src/lib/clientAuthCrypto');
const { allowVeterinaryDashboard } = require('../backend/src/middleware/allowVeterinaryDashboard');
const { effectiveAccess } = require('../backend/src/services/dashboard-access.service');
const dashboard = require('../backend/src/routes/dashboard/appointments.routes');
const capacityRouter = require('../backend/src/routes/dashboard/agenda-capacity.routes');
const portal = require('../backend/src/routes/public-api.routes');
after(() => db.$disconnect());

const dateKey = '2099-01-06'; // martes, Bogotá
const at = (minute) => new Date(Date.parse(dateKey + 'T09:00:00-05:00') + minute * 60000);
const minutesFromOpening = hour => Math.round((hour - 9) * 60);

async function fixture(t, { area = 'vet', count = 1, limit = count, duration = 60,
  individual = 1, legacy = false, pets = 6, modules, role = 'admin', plan = 'free' } = {}) {
  const tenantId = randomUUID();
  const module = area === 'vet' ? 'veterinary' : 'grooming';
  const staff = Array.from({ length: count }, () => randomUUID()).sort();
  const policy = { limit, defaultMinutes: duration, lastStart: '17:00',
    staffLimits: individual === 1 ? {} : { [staff[0]]: individual } };
  const marker = 'agenda-test-' + tenantId;
  await db.tenant.create({ data: {
    id: tenantId, slug: marker, phone: marker, name: 'Prueba de capacidad', plan, activeModules: modules ?? [module],
    businessHours: { tue: { active: true, open: '09:00', close: '17:20' } },
    ...(legacy ? {} : { agendaCapacity: { [area]: policy } }),
  } });
  t.after(async () => {
    // Only rows owned by this invocation, even in the shared CI service.
    const where = { tenantId };
    await db.$transaction(async tx => {
      await tx.tenant.findFirstOrThrow({ where: { id: tenantId, slug: marker, phone: marker } });
      await tx.appointment.deleteMany({ where });
      await tx.appointmentBookingGuard.deleteMany({ where });
      await tx.staffAvailability.deleteMany({ where: { staff: where } });
      await tx.staff.deleteMany({ where });
      await tx.pet.deleteMany({ where });
      await tx.user.deleteMany({ where });
      await tx.service.deleteMany({ where });
      await tx.serviceCategory.deleteMany({ where });
      await tx.tenant.delete({ where: { id: tenantId } });
    });
  });
  const { id: categoryId } = await db.serviceCategory.create({ data: { tenantId, name: module } });
  const service = await db.service.create({ data: { tenantId, categoryId, name: 'Servicio de prueba', duration, basePrice: 50000 } });
  const { id: userId } = await db.user.create({ data: { tenantId, name: 'Prueba', phone: marker } });
  await db.staff.createMany({ data: staff.map(id => ({
    id, tenantId, role: area === 'vet' ? 'vet' : 'groomer', name: 'Profesional ' + id,
  })) });
  const animals = Array.from({ length: pets }, (_, i) => ({
    id: randomUUID(), tenantId, ownerId: userId, name: 'Mascota ' + i, type: 'dog',
  }));
  await db.pet.createMany({ data: animals });
  const scope = { tenantId, serviceType: area, serviceId: service.id };
  const book = (index, minute, staffId, extra) => createAppointment({
    ...scope, userId, petId: animals[index].id, petName: animals[index].name, petType: 'dog',
    date: at(minute), staffId, ...extra,
  });
  const rows = () => db.appointment.findMany({ where: { tenantId }, orderBy: { date: 'asc' } });
  const slots = async (staffId, manual = true) =>
    (await listAvailableSlotsForDate({ ...scope, staffId, dateKey, manual })).map(minutesFromOpening);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.tenant = { tenantId };
    req.actor = { type: role, name: 'Equipo de prueba' };
    req.apiKey = { tenantId, scopes: ['write:appointments', 'read:availability'] };
    next();
  });
  app.use('/dashboard', allowVeterinaryDashboard, dashboard, capacityRouter);
  app.use('/public', portal);
  const post = (index, minute, staffId) => request(app).post('/dashboard/appointments').send({
    dateKey, hour: 9 + minute / 60, userId, petId: animals[index].id, serviceId: service.id, staffId,
  });
  return { tenantId, userId, staff, animals, service, scope, app, book, rows, slots, post };
}

const configPath = '/dashboard/agenda-capacity';
const areaConfig = { limit: 2, defaultMinutes: 90, staffLimits: {}, lastStart: '17:00' };
const configure = (f, areas) => request(f.app).put(configPath).send({ areas });

test('Migration keeps pre-existing reception slots and their unique index without enabling capacity', async () => {
  const { Client } = require('../backend/node_modules/pg');
  const sql = require('node:fs').readFileSync(require('node:path').join(__dirname,
    '../prisma/migrations/20261214230000_agenda_capacity/migration.sql'), 'utf8');
  const client = new Client({ connectionString: isolated });
  await client.connect();
  try {
    // Session-private tables only. Never resolve migration names against public.
    await client.query(`
      SET search_path TO pg_temp;
      CREATE TEMP TABLE "Tenant" (id text PRIMARY KEY);
      CREATE TEMP TABLE "Appointment" ("tenantId" text, "availabilityBucket" text, date timestamp,
        status text, "staffId" text);
      CREATE UNIQUE INDEX appointment_tenant_bucket_slot_active_unique
        ON "Appointment" ("tenantId", "availabilityBucket", date)
        WHERE status != 'cancelled' AND "tenantId" IS NOT NULL AND "availabilityBucket" IS NOT NULL;
      INSERT INTO "Tenant" VALUES ('old');
      INSERT INTO "Appointment" VALUES
        ('old','grooming','2099-01-06 09:00','confirmed','a'),
        ('old','grooming','2099-01-06 09:20','confirmed','a'),
        ('old','grooming','2099-01-06 09:00','cancelled',null);
    `);
    const before = await client.query('SELECT * FROM "Appointment" ORDER BY date, status');
    await client.query(sql);
    assert.deepEqual((await client.query('SELECT * FROM "Tenant"')).rows, [{ id: 'old', agendaCapacity: null }]);
    assert.deepEqual((await client.query('SELECT * FROM "Appointment" ORDER BY date, status')).rows,
      before.rows.map(row => ({ ...row, capacityMinutes: null })));
    await assert.rejects(client.query(`INSERT INTO "Appointment" VALUES
      ('old','grooming','2099-01-06 09:00','confirmed','b',null)`), { code: '23505' });
    await assert.rejects(client.query(`INSERT INTO "Appointment" VALUES
      ('old','grooming','2099-01-06 10:00','confirmed',null,90)`), { code: '23514' });
  } finally { await client.end(); }
});

test('Configuration is explicit, tenant-scoped and protected from incompatible changes', async t => {
  const f = await fixture(t, { area: 'grooming', duration: 90, legacy: true, count: 2 });
  const foreign = await fixture(t, { area: 'grooming', legacy: true });
  const before = await request(f.app).get(configPath).expect(200);
  assert.deepEqual(before.body.areas, {});
  assert.deepEqual(before.body.staff.map(s => s.id).sort(), f.staff);
  for (const change of [{ limit: 0 }, { limit: 1.5 }, { lastStart: '24:00' }, { defaultMinutes: 0 },
    { staffLimits: { [foreign.staff[0]]: 2 } }, { staffLimits: { [f.staff[0]]: 101 } }]) {
    await configure(f, { grooming: { ...areaConfig, ...change } }).expect(400);
  }
  await configure(f, { vet: areaConfig }).expect(400);
  await request(f.app).put(configPath).send({ areas: {}, tenantId: foreign.tenantId }).expect(400);
  assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: f.tenantId } })).agendaCapacity, null);
  await configure(f, { grooming: areaConfig }).expect(200);
  const answer = await request(f.app).get('/dashboard/appointments/available-slots')
    .query({ dateKey, serviceId: f.service.id }).expect(200);
  assert.equal(answer.body.capacityEnabled, true);
  await f.post(0, 0).expect(201);
  await f.post(1, 0).expect(201);
  await configure(f, { grooming: { ...areaConfig, limit: 1 } }).expect(409);
  await configure(f, {}).expect(409);
  assert.deepEqual((await request(f.app).get(configPath)).body.areas, { grooming: areaConfig });
  assert.deepEqual((await request(foreign.app).get(configPath)).body.areas, {});
  for (const a of await f.rows()) await cancelAppointment(f.userId, a.id, f.tenantId);
  await configure(f, {}).expect(200);
  assert.deepEqual((await request(f.app).get(configPath)).body.areas, {});
});

test('No changes by reception, clinicians, groomers or a shop without agenda', async t => {
  for (const opts of [{ role: 'receptionist' }, { role: 'vet' }, { role: 'groomer' }, { modules: ['retail'] }]) {
    const f = await fixture(t, { ...opts, legacy: true });
    await request(f.app).get(configPath).expect(403);
    await configure(f, { vet: areaConfig }).expect(403);
    assert.equal((await db.tenant.findUniqueOrThrow({ where: { id: f.tenantId } })).agendaCapacity, null);
  }
});

test('Activation leaves previous unassigned and overlapping visits untouched', async t => {
  for (const assigned of [true, false]) {
    const f = await fixture(t, { legacy: true, area: 'grooming', duration: 90 });
    await f.book(0, 0, assigned ? f.staff[0] : undefined);
    if (assigned) await f.book(1, 20, f.staff[0]);
    const before = await f.rows();
    await configure(f, { grooming: areaConfig }).expect(409);
    assert.deepEqual(await f.rows(), before);
    assert.deepEqual((await request(f.app).get(configPath)).body.areas, {});
  }
});

test('Reassignment racing a lower staff limit never exceeds the saved policy', async t => {
  const f = await fixture(t, { count: 2, individual: 2 });
  await f.book(0, 0, f.staff[0]);
  const b = await f.book(1, 0, f.staff[1]);
  const changes = await Promise.all([
    configure(f, { vet: { ...areaConfig, defaultMinutes: 60 } }),
    request(f.app).patch('/dashboard/appointments/' + b.id).send({ staffId: f.staff[0] }),
  ]);
  assert.deepEqual(changes.map(r => r.status).sort(), [200, 409]);
  const { areas } = (await request(f.app).get(configPath).expect(200)).body;
  assert.equal((await f.rows()).filter(a => a.staffId === f.staff[0]).length, areas.vet.staffLimits[f.staff[0]] ?? 1);
});

test('Legacy keeps the 20-minute reception interval and the A6 same-start constraint', async t => {
  const old = await fixture(t, { area: 'grooming', duration: 90, count: 2, legacy: true });
  const before = await old.book(0, 0, old.staff[0]);
  await old.book(1, 20, old.staff[0]);
  await assert.rejects(old.book(2, 0, old.staff[1]), SlotAlreadyBookedError);
  await assert.rejects(db.appointment.create({ data: {
    ...old.scope, userId: old.userId, petId: old.animals[2].id, petName: old.animals[2].name,
    petType: 'dog', date: at(0), availabilityBucket: 'grooming', staffId: old.staff[1],
  } }), { code: 'P2002' });
  assert.deepEqual((await old.rows()).map(a => a.capacityMinutes), [null, null]);
  assert.deepEqual((await old.rows())[0], before);
});

test('Opt-in and legacy tenants can take the same time without leaking staff or capacity', async t => {
  const old = await fixture(t, { area: 'grooming', duration: 90, legacy: true });
  const current = await fixture(t, { area: 'grooming', duration: 90 });
  await Promise.all([old.book(0, 0, old.staff[0]), current.book(0, 0)]);
  await old.book(1, 20, old.staff[0]);
  await assert.rejects(current.book(1, 20), SlotAlreadyBookedError);
  await old.post(3, 180, current.staff[0]).expect(404);
  assert.equal((await old.rows()).length, 2);
  assert.equal((await current.rows()).length, 1);
});

test('Basic and Pro explain capacity without affecting businesses on Evaluation or Custom', async t => {
  const readSettings = tenantId => db.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { plan: true, businessHours: true, agendaCapacity: true, activeModules: true },
  });
  const controls = [];
  for (const plan of ['free', 'custom']) {
    const control = await fixture(t, { plan, modules: ['grooming', 'veterinary'] });
    await control.book(0, 0, control.staff[0]);
    const settings = await readSettings(control.tenantId);
    const bookings = await control.rows();
    const requested = await request(control.app).get('/dashboard/appointments/available-slots')
      .query({ dateKey, serviceId: control.scope.serviceId, staffId: control.staff[0], plan: 'pro' }).expect(200);
    const slots = await listAvailableSlotsForDate({ ...control.scope, dateKey, staffId: control.staff[0], manual: true });
    assert.deepEqual(requested.body, { slots, capacityEnabled: true });
    controls.push({ control, settings, bookings });
  }

  for (const plan of ['basic', 'pro']) {
    await t.test(plan, async subtest => {
      const standard = await fixture(subtest, {
        plan, area: 'grooming', modules: ['grooming', 'veterinary'], legacy: true, duration: 90,
      });
      const vet = await db.staff.create({
        data: { tenantId: standard.tenantId, name: 'Veterinaria de prueba', role: 'vet' },
      });
      const category = await db.serviceCategory.create({
        data: { tenantId: standard.tenantId, name: 'veterinary' },
      });
      const consult = await db.service.create({
        data: { tenantId: standard.tenantId, categoryId: category.id, name: 'Consulta de prueba', duration: 30, basePrice: 50000 },
      });
      const bookConsult = (index, hour) => request(standard.app).post('/dashboard/appointments').send({
        dateKey, hour, userId: standard.userId, petId: standard.animals[index].id,
        serviceId: consult.id, staffId: vet.id,
      });
      const settings = { vet: { limit: 1, staffLimits: { [vet.id]: 1 }, defaultMinutes: 30, lastStart: null } };
      await configure(standard, settings).expect(200);
      assert.deepEqual((await readSettings(standard.tenantId)).agendaCapacity, settings);

      await standard.post(0, 0, standard.staff[0]).expect(201);
      await standard.post(1, 20, standard.staff[0]).expect(201);
      assert.equal((await standard.slots(standard.staff[0]))[0], 40);
      const sharedSlots = await request(standard.app).get('/dashboard/appointments/available-slots')
        .query({ dateKey, serviceId: standard.scope.serviceId }).expect(200);
      assert.equal(Object.hasOwn(sharedSlots.body, 'showCapacityHint'), false);

      await bookConsult(2, 9).expect(201);
      const veterinarySlots = await request(standard.app).get('/dashboard/appointments/available-slots')
        .query({ dateKey, serviceId: consult.id, staffId: vet.id }).expect(200);
      assert.equal(veterinarySlots.body.showCapacityHint, true);
      assert(!veterinarySlots.body.slots.includes(9));
      await bookConsult(3, 9).expect(409);
      await bookConsult(3, 9.5).expect(201);
      const bookings = await standard.rows();
      assert.deepEqual(bookings.filter(a => a.availabilityBucket === 'grooming').map(a => a.capacityMinutes), [null, null]);
      assert.deepEqual(bookings.filter(a => a.availabilityBucket === 'vet').map(a => a.capacityMinutes), [30, 30]);

      for (const { control, settings, bookings } of controls) {
        assert.deepEqual(await readSettings(control.tenantId), settings);
        assert.deepEqual(await control.rows(), bookings);
      }
    });
  }
});

test('Grooming 20/90: actual duration survives catalogue change, next automatic slot skips impossible starts', async t => {
  const f = await fixture(t, { area: 'grooming', duration: 90 });
  const first = await f.book(0, 0);
  assert.equal(first.staffId, f.staff[0]);
  assert.equal(first.capacityMinutes, 90);
  await db.service.update({ where: { id: f.service.id }, data: { duration: 20 } });
  for (const m of [20, 80]) await f.post(1, m, f.staff[0]).expect(409);
  assert.equal((await f.slots(f.staff[0]))[0], 100);
  assert.equal((await f.slots(undefined, false))[0], 100);
  const next = await findNextAvailableGroomingSlot({ ...f.scope, referenceDate: at(-60) });
  assert.equal(next.date, dateKey);
  assert.equal(minutesFromOpening(next.hour), 100);
  const offer = await request(f.app).post('/public/availability/slots').send({ dateKey, serviceId: f.service.id }).expect(200);
  assert.equal(offer.body.slots.date, dateKey);
  assert.equal(minutesFromOpening(offer.body.slots.hour), 100);
  await f.post(1, 100).expect(201);
  assert.deepEqual((await f.rows()).map(a => a.capacityMinutes), [90, 20]);
});

test('Generic reservation honors the configured duration, independently of the catalogue', async t => {
  const f = await fixture(t, { duration: 90 });
  await db.service.update({ where: { id: f.service.id }, data: { duration: 30 } });
  const visit = await f.book(0, 0, undefined, { serviceId: null });
  assert.equal(visit.capacityMinutes, 90);
  assert.equal(visit.serviceId, null);
  assert.equal((await f.slots())[0], 90);
  await assert.rejects(f.book(1, 60), SlotAlreadyBookedError);
  await f.book(1, 90);
});

test('Pet shop alone has POS and inventory access with no available scheduling channel', async t => {
  const f = await fixture(t, { modules: ['retail'], legacy: true, count: 0 });
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: f.tenantId } });
  const { capabilities } = effectiveAccess({ type: 'admin' }, tenant.activeModules);
  assert(capabilities.cash && capabilities.inventory_manage && !capabilities.schedule);
  await f.post(0, 0).expect(403);
  await request(f.app).post('/public/availability/slots').send({ dateKey, serviceId: f.service.id }).expect(404);
  assert.deepEqual(await f.rows(), []);
});

async function sharedProfessional(t, legacy) {
  const f = await fixture(t, { area: 'grooming', duration: 90, modules: ['grooming', 'veterinary'], legacy });
  const admin = await db.staff.create({ data: { tenantId: f.tenantId, name: 'Admin', role: 'admin' } });
  const vet = await db.serviceCategory.create({ data: { tenantId: f.tenantId, name: 'veterinary' } });
  const exam = await db.service.create({ data: {
    tenantId: f.tenantId, categoryId: vet.id, name: 'Consulta', duration: 30, basePrice: 30000,
  } });
  const requestExam = minute => request(f.app).post('/dashboard/appointments').send({
    dateKey, hour: 9 + minute / 60, userId: f.userId, petId: f.animals[1].id,
    serviceId: exam.id, staffId: admin.id,
  });
  return { f, admin, requestExam, exam };
}

test('Activation refuses a cross-area overlap and protects earlier visits without rewriting them', async t => {
  const { f, admin, requestExam } = await sharedProfessional(t, true);
  await f.post(0, 0, admin.id).expect(201);
  await requestExam(30).expect(201);
  const before = await f.rows();
  await configure(f, { grooming: areaConfig }).expect(409);
  assert.deepEqual(await f.rows(), before);
  await cancelAppointment(f.userId, before[1].id, f.tenantId);
  await configure(f, { grooming: areaConfig }).expect(200);
  await requestExam(30).expect(409);
  await requestExam(90).expect(201);
  assert.deepEqual((await f.rows())[0], before[0]);
});

test('A legacy grooming visit cannot start across a managed consultation or switch into its area', async t => {
  const { f, admin, requestExam, exam } = await sharedProfessional(t, true);
  await configure(f, { vet: areaConfig }).expect(200);
  await requestExam(30).expect(201);
  await f.post(0, 0, admin.id).expect(409);
  await f.post(0, 60, admin.id).expect(201);
  await f.book(2, 180, null);
  const before = await f.rows();
  assert.equal(before[2].staffId, null);
  await request(f.app).patch('/dashboard/appointments/' + before[1].id).send({ serviceId: exam.id }).expect(422);
  await request(f.app).patch('/dashboard/appointments/' + before[2].id).send({ serviceId: exam.id }).expect(422);
  assert.deepEqual(await f.rows(), before);
});

test('An explicitly selected admin cannot overlap a 90-minute grooming appointment in a legacy veterinary area', async t => {
  const { f, admin, requestExam } = await sharedProfessional(t, false);
  await f.post(0, 0, admin.id).expect(201);
  await requestExam(30).expect(409);
  await requestExam(90).expect(201);
  assert.deepEqual((await f.rows()).map(a => a.capacityMinutes), [90, null]);
});

test('A 17:00 reception can finish after close, with the full shift and exceptions enforced', async t => {
  const f = await fixture(t, { area: 'grooming', duration: 90 });
  assert((await f.slots()).includes(480));
  await f.post(0, 500).expect(409);
  await f.post(0, 480).expect(201);
  await db.staffAvailability.create({ data: { staffId: f.staff[0], type: 'planned_absence',
    startAt: at(60), endAt: at(120) } });
  await f.post(1, 0).expect(409); // Absence starts during, not before, the service.
  assert.equal((await f.slots())[0], 120);
  await db.agendaException.create({ data: { tenantId: f.tenantId, scope: 'grooming', mode: 'closed', startDate: dateKey } });
  assert.deepEqual(await f.slots(), []);
  await f.post(1, 120).expect(409);
  assert.equal((await f.rows()).length, 1);
});

test('Two adjacent visits consume one place at a time, including when a third spans their boundary', async t => {
  const f = await fixture(t, { count: 3, limit: 2 });
  await f.book(0, 0, f.staff[0]);
  await f.book(1, 60, f.staff[0]);
  await f.book(2, 30, f.staff[1]);
  await assert.rejects(f.book(3, 30, f.staff[2]), SlotAlreadyBookedError);
  assert.deepEqual((await f.rows()).map(a => a.date), [at(0), at(30), at(60)]);
  assert.equal((await f.slots(f.staff[2]))[0], 90);
});

test('Two veterinarians can start at exactly the same time and an ineligible third cannot be substituted', async t => {
  const f = await fixture(t, { count: 3 });
  await db.staff.update({ where: { id: f.staff[0] }, data: { serviceScope: 'selected' } });
  await Promise.all([f.post(0, 0).expect(201), f.post(1, 0).expect(201)]);
  await f.post(2, 0).expect(409);
  const rows = await f.rows();
  assert.deepEqual(rows.map(row => row.staffId).sort(), f.staff.slice(1));
  assert(rows.every(row => row.date.getTime() === at(0).getTime()));
});

test('Two concurrent appointments per groomer, independent from the larger area limit', async t => {
  const f = await fixture(t, { area: 'grooming', duration: 90, individual: 2, limit: 3 });
  await f.post(0, 0).expect(201);
  await f.post(1, 20).expect(201);
  await f.post(2, 40).expect(409);
  await f.post(2, 100).expect(201);
  assert.deepEqual((await f.rows()).map(a => a.staffId), Array(3).fill(f.staff[0]));
});

test('Rescheduling is atomic, cancellation frees the target and reassignment respects occupancy', async t => {
  const f = await fixture(t, { count: 2 });
  const a = await f.book(0, 0, f.staff[0]);
  const b = await f.book(1, 120, f.staff[0]);
  await f.book(2, 120, f.staff[1]);
  const move = () => rescheduleAppointment({ ...f.scope, userId: f.userId, appointmentId: a.id, date: at(120) });
  await assert.rejects(move(), SlotAlreadyBookedError);
  assert.deepEqual((await f.rows())[0], a);
  await cancelAppointment(f.userId, b.id, f.tenantId);
  const moved = await move();
  assert.equal(moved.staffId, a.staffId);
  assert.deepEqual(moved.date, at(120));
  await f.post(3, 0, f.staff[0]).expect(201);
  await request(f.app).patch('/dashboard/appointments/' + a.id).send({ staffId: f.staff[1] }).expect(409);
  assert.deepEqual(await db.appointment.findUnique({ where: { id: a.id } }), moved);
});

for (const count of [1, 2]) {
  test('100 simultaneous requests for ' + count + ' place(s) have no unexpected failures', async t => {
    const f = await fixture(t, { count, pets: 100 });
    // Different pets avoid a false pass caused by the pet/service/day constraint.
    // The second race also uses staggered starts that overlap for 30 minutes.
    const results = await Promise.allSettled(f.animals.map((_, i) => f.book(i, count === 1 ? 0 : (i % 2) * 30)));
    const saved = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    const rejected = results.filter(r => r.status === 'rejected');
    for (const { reason } of rejected) assert(reason instanceof SlotAlreadyBookedError, String(reason));
    assert.equal(saved.length, count);
    assert.equal(rejected.length, 100 - count);
    assert.deepEqual(saved.map(row => row.staffId).sort(), f.staff);
    assert.deepEqual((await f.rows()).map(row => row.id).sort(), saved.map(row => row.id).sort());
    t.diagnostic('Accepted ' + saved.length + ', capacity conflicts ' + rejected.length + ', other failures 0');
  });
}

test('50 concurrent Dashboard and Portal requests share one place, even with two free veterinarians', async t => {
  const f = await fixture(t, { count: 2, limit: 1, pets: 50 });
  const token = generateSessionToken();
  await db.clientSession.create({ data: { tenantId: f.tenantId, userId: f.userId,
    tokenHash: hashSecret(token), expiresAt: new Date(Date.now() + 300000) } });
  const responses = await Promise.all(f.animals.map((pet, i) => i % 2
    ? request(f.app).post('/public/appointments').set('x-client-token', token).send({
      serviceId: f.service.id, dateKey, hour: 9, petName: pet.name, petType: pet.type,
    })
    : f.post(i, 0)));
  const created = responses.filter(r => r.status === 201);
  assert.equal(created.length, 1);
  for (const r of responses) if (r.status !== 201) assert.equal(r.status, 409, JSON.stringify(r.body));
  const rows = await f.rows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, created[0].body.id);
  assert(f.staff.includes(rows[0].staffId));
  assert.equal(await db.pet.count({ where: { tenantId: f.tenantId } }), 50);
  const available = await request(f.app).post('/public/availability/slots')
    .send({ serviceId: f.service.id, dateKey }).expect(200);
  assert.equal(available.body.slots.dateKey, dateKey);
  assert.equal(available.body.slots.hours[0], 10);
  t.diagnostic('HTTP 201 x 1, HTTP 409 x 49, one persisted appointment');
});

test('Two competing moves keep the losing visit at its original time', async t => {
  const f = await fixture(t);
  const a = await f.book(0, 0);
  const b = await f.book(1, 120);
  const moves = await Promise.allSettled([a, b].map(visit => rescheduleAppointment({
    userId: f.userId, tenantId: f.tenantId, appointmentId: visit.id, date: at(60),
  })));
  const losses = moves.filter(r => r.status === 'rejected');
  assert.equal(losses.length, 1);
  assert(losses[0].reason instanceof SlotAlreadyBookedError);
  const rows = await f.rows();
  assert.equal(rows.length, 2);
  for (const [i, visit] of [a, b].entries()) {
    const row = rows.find(v => v.id === visit.id);
    assert.deepEqual(row.date, moves[i].status === 'fulfilled' ? at(60) : visit.date);
    assert.equal(row.staffId, visit.staffId);
  }
});

test('A cancellation racing a new reservation never leaves two active visits', async t => {
  const f = await fixture(t);
  const a = await f.book(0, 0);
  const [cancel, book] = await Promise.allSettled([cancelAppointment(f.userId, a.id, f.tenantId), f.book(1, 0)]);
  assert.equal(cancel.status, 'fulfilled');
  assert.equal(cancel.value.status, 'cancelled');
  if (book.status === 'rejected') {
    assert(book.reason instanceof SlotAlreadyBookedError);
    await f.book(1, 0);
  }
  const rows = await f.rows();
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.id === a.id).status, 'cancelled');
  assert.equal(rows.find(row => row.petId === f.animals[1].id).status, 'confirmed');
});
