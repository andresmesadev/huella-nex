const { isDeepStrictEqual } = require('node:util');
const { interval, peakOccupancy, hasCrossAreaOverlap } = require('../contexts/agenda/domain/capacity');
const { compatibleRole } = require('../contexts/staff/domain/rules/service-scope.rules');
const { MODULE, OCCUPIED, fields } = require('./agenda-capacity.service');
const { dayBoundsInTimezone, toDateKey } = require('../lib/timezone');

class PolicyError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const positive = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
const validTime = value => value === null || (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value));

function validateAreas(body, staff, modules) {
  if (!record(body) || Object.keys(body).length !== 1 || !record(body.areas)) throw new PolicyError('Revisa las áreas de la agenda.');
  for (const [key, area] of Object.entries(body.areas)) {
    if (!Object.hasOwn(MODULE, key) || !modules.includes(MODULE[key])) throw new PolicyError('El área no está habilitada.');
    if (!record(area) || Object.keys(area).some(k => !['limit', 'staffLimits', 'defaultMinutes', 'lastStart'].includes(k))
      || !positive(area.limit, 100) || !positive(area.defaultMinutes, 1440) || !validTime(area.lastStart) || !record(area.staffLimits)) {
      throw new PolicyError('Revisa los cupos, la duración y la última recepción.');
    }
    const eligible = new Set(staff.filter(s => compatibleRole(s, MODULE[key])).map(s => s.id));
    for (const [id, limit] of Object.entries(area.staffLimits)) {
      if (!eligible.has(id) || !positive(limit, 100)) throw new PolicyError('Revisa el profesional y sus cupos en esta área.');
    }
  }
  return body.areas;
}

async function getConfig(db, tenantId) {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { activeModules: true, agendaCapacity: true } });
  if (!tenant) throw new PolicyError('Establecimiento no disponible.', 404);
  const modules = tenant.activeModules ?? ['grooming', 'veterinary'];
  if (!Object.values(MODULE).some(m => modules.includes(m))) throw new PolicyError('Este negocio no tiene agenda habilitada.', 403);
  const staff = await db.staff.findMany({
    where: { tenantId, active: true, role: { in: ['admin', 'vet', 'groomer'] } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, role: true, name: true },
  });
  return { areas: tenant.agendaCapacity ?? {}, modules, staff };
}

function protectAppointments(rows, policy) {
  if (!policy) {
    if (rows.some(r => r.capacityMinutes != null)) throw new PolicyError('Hay citas activas con capacidad reservada. Revisa la agenda antes de desactivar el área.', 409);
    return;
  }
  if (rows.some(r => !r.staffId)) throw new PolicyError('Asigna las citas pendientes del área antes de activar la capacidad.', 409);
  const all = rows.map(r => interval(r, policy.defaultMinutes));
  if (peakOccupancy(all) > policy.limit) throw new PolicyError('Las citas vigentes superan los cupos del área. Revisa la agenda.', 409);
  const byStaff = new Map();
  for (const row of all) {
    if (!byStaff.has(row.staffId)) byStaff.set(row.staffId, []);
    byStaff.get(row.staffId).push(row);
  }
  for (const [id, intervals] of byStaff) {
    if (peakOccupancy(intervals) > (policy.staffLimits[id] ?? 1)) throw new PolicyError('Hay citas que superan el cupo de un profesional. Revisa los cruces.', 409);
  }
}

async function updateConfig(db, tenantId, body) {
  return db.$transaction(async tx => {
    // Synchronize with assignment changes without serializing unrelated legacy staff.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'agenda-policy:' + tenantId})::bigint)::text AS locked`;
    for (const bucket of Object.keys(MODULE)) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + ':' + bucket})::bigint)::text AS locked`;
    }
    const current = await getConfig(tx, tenantId);
    const requested = validateAreas(body, current.staff, current.modules);
    const areas = { ...current.areas };
    let rows;
    for (const [bucket, module] of Object.entries(MODULE)) {
      if (!current.modules.includes(module) || isDeepStrictEqual(areas[bucket], requested[bucket])) continue;
      rows ??= await tx.appointment.findMany({
        where: { tenantId, availabilityBucket: { in: Object.keys(MODULE) }, status: { in: OCCUPIED },
          date: { gte: dayBoundsInTimezone(toDateKey(new Date())).start } },
        select: fields,
      });
      protectAppointments(rows.filter(r => r.availabilityBucket === bucket), requested[bucket]);
      if (requested[bucket]) areas[bucket] = requested[bucket];
      else delete areas[bucket];
    }
    if (!isDeepStrictEqual(areas, current.areas)) {
      if (Object.keys(areas).length && hasCrossAreaOverlap(rows.map(r => interval(r, areas[r.availabilityBucket]?.defaultMinutes ?? 60)))) {
        throw new PolicyError('Hay citas de un mismo profesional que se cruzan entre áreas. Revisa la agenda.', 409);
      }
      await tx.tenant.update({ where: { id: tenantId }, data: { agendaCapacity: areas }, select: { id: true } });
    }
    return { ...current, areas };
  });
}
module.exports = { getConfig, updateConfig, PolicyError, validateAreas, protectAppointments };
