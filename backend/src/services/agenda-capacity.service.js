const { dayBoundsInTimezone, getDecimalHourInTimezone, isMinutePrecisionHour, toDateKey, zonedDateTimeToUtc } = require('../lib/timezone');
const { compatibleRole, canProvideService } = require('../contexts/staff/domain/rules/service-scope.rules');
const { staffWindowReason } = require('../contexts/staff/domain/rules/staff-window.rules');
const { interval, fits } = require('../contexts/agenda/domain/capacity');
const { appointmentBookingCategory } = require('./dashboard-access.service');
const { SlotAlreadyBookedError } = require('./errors/slot-already-booked.error');

const MODULE = { grooming: 'grooming', vet: 'veterinary' };
const OCCUPIED = ['pending', 'confirmed', 'arrived', 'in_progress'];
const CLOSED = { allows: () => false, choose: () => null };
const fields = {
  availabilityBucket: true, capacityMinutes: true, staffId: true, date: true,
  service: { select: { duration: true } },
};

async function readSettings(db, tenantId, bucket) {
  if (!tenantId || !Object.hasOwn(MODULE, bucket) || !db.tenant?.findUnique) return null;
  return db.tenant.findUnique({
    where: { id: tenantId }, select: { agendaCapacity: true, businessHours: true, activeModules: true },
  });
}
async function getCapacityPolicy(db, tenantId, bucket) {
  const tenant = await readSettings(db, tenantId, bucket);
  return tenant?.agendaCapacity?.[bucket] ?? null;
}

// Read once per day for slot suggestions. The write path rebuilds this snapshot
// under the same area lock as A6, then verifies the chosen professional's lock.
async function prepareCapacity(db, input, settings) {
  const { tenantId, bucket, dateKey, excludeAppointmentId } = input;
  const tenant = settings === undefined ? await readSettings(db, tenantId, bucket) : settings;
  const policy = tenant?.agendaCapacity?.[bucket];
  if (!policy) return null;
  if (Array.isArray(tenant.activeModules) && !tenant.activeModules.includes(MODULE[bucket])) return CLOSED;
  const { resolveHourWindow, isBusinessDay } = require('./availability.service');
  const { getAgendaExceptionForDate } = require('./agenda-exception.service');
  const exception = await getAgendaExceptionForDate(tenantId, dateKey, bucket, db);
  if (!isBusinessDay(dateKey, tenant.businessHours, bucket, exception)) return CLOSED;
  const { startHour, endHourExclusive } = resolveHourWindow(bucket, dateKey, tenant.businessHours, exception);
  if (startHour == null || endHourExclusive == null) return CLOSED;
  const first = Math.round(startHour * 60), closing = Math.round(endHourExclusive * 60);
  const last = policy.lastStart ? Number(policy.lastStart.slice(0, 2)) * 60 + Number(policy.lastStart.slice(3)) : 1439;
  const step = bucket === 'grooming' ? 20 : 30;

  const original = excludeAppointmentId ? await db.appointment.findFirst({
    where: { id: excludeAppointmentId, tenantId, availabilityBucket: bucket, status: { in: OCCUPIED } },
    select: { staffId: true, serviceId: true, capacityMinutes: true },
  }) : null;
  if (excludeAppointmentId && !original) return CLOSED;
  const serviceId = input.serviceId === undefined ? original?.serviceId : input.serviceId;
  const staffId = input.staffId ?? original?.staffId;
  const service = serviceId ? await db.service.findFirst({
    where: { id: serviceId, tenantId, active: true, requiresAppointment: true },
    select: { duration: true, category: { select: { name: true } } },
  }) : null;
  if (serviceId && (!service || appointmentBookingCategory(service) !== MODULE[bucket])) return CLOSED;
  const minutes = original && original.serviceId === serviceId && original.capacityMinutes != null
    ? original.capacityMinutes : (service?.duration ?? policy.defaultMinutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return CLOSED;
  const { start, end } = dayBoundsInTimezone(dateKey);
  const staff = await db.staff.findMany({
    where: { tenantId, active: true, ...(staffId ? { id: staffId } : { role: bucket === 'grooming' ? 'groomer' : 'vet' }) },
    select: { id: true, active: true, role: true, availability: true, serviceScope: true, capabilities: true, availabilities: true },
    orderBy: { id: 'asc' },
  });
  const candidates = staff.filter(s => compatibleRole(s, MODULE[bucket]) && canProvideService(s, s.capabilities, serviceId));
  if (!candidates.length) return CLOSED;
  const rows = await db.appointment.findMany({
    where: { tenantId, date: { gte: start, lte: end }, status: { in: OCCUPIED },
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}) },
    select: fields,
  });
  const intervals = rows.map(row => interval(row, tenant.agendaCapacity[row.availabilityBucket]?.defaultMinutes ?? 60));
  function choose(hour) {
    const at = Math.round(hour * 60);
    if (!isMinutePrecisionHour(hour) || at < first || at >= closing || at > last || (at - first) % step !== 0) return null;
    const from = zonedDateTimeToUtc(dateKey, hour), to = new Date(from.getTime() + minutes * 60000);
    const match = candidates.find(s => fits(intervals, +from, +to, s.id, bucket, policy)
      && !staffWindowReason(s, s.availabilities, from, to));
    return match ? { staffId: match.id, capacityMinutes: minutes } : null;
  }
  return { choose, allows: hour => Boolean(choose(hour)) };
}

// Caller already holds tenantId:bucket. Never trust a prior availability GET.
async function reserveCapacity(tx, { tenantId, bucket, date, serviceId, staffId, excludeAppointmentId }) {
  const input = { tenantId, bucket, dateKey: toDateKey(date), serviceId, staffId, excludeAppointmentId };
  const snapshot = await prepareCapacity(tx, input);
  if (!snapshot) return null;
  const hour = getDecimalHourInTimezone(date);
  const conflict = () => new SlotAlreadyBookedError({ tenantId, availabilityBucket: bucket, date, capacity: true });
  const chosen = snapshot.choose(hour);
  if (!chosen || date.getTime() !== +zonedDateTimeToUtc(input.dateKey, hour)) throw conflict();
  await require('./staff-scheduling.service').lockStaff(tx, chosen.staffId);
  const verified = await prepareCapacity(tx, { ...input, staffId: chosen.staffId });
  const result = verified?.choose(hour);
  if (!result) throw conflict();
  return result;
}

module.exports = { readSettings, getCapacityPolicy, prepareCapacity, reserveCapacity, MODULE, OCCUPIED, fields };
