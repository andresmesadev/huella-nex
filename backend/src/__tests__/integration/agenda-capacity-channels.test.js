// ADR 036. Recorre los adaptadores reales con reloj y repositorios aislados.
// Las pruebas PostgreSQL cubren los cálculos y la carrera al confirmar.
const express = require('express');
const request = require('supertest');
jest.mock('../../lib/prisma', () => ({
  apiKey: { findUnique: jest.fn(), update: jest.fn() },
  clientSession: { findUnique: jest.fn(), update: jest.fn() },
  appointment: { findMany: jest.fn() },
}));
jest.mock('../../contexts/services', () => ({ getServiceCategory: jest.fn() }));
jest.mock('../../contexts/staff', () => ({ resolveStaffAvailability: jest.fn() }));
jest.mock('../../services/openai.service', () => ({ generateReply: jest.fn() }));
jest.mock('../../services/appointment.service', () => ({
  ...jest.requireActual('../../services/appointment.service'),
  createAppointment: jest.fn(),
}));
jest.mock('../../services/business-config.service', () => ({
  getBusinessHours: jest.fn(),
  getActiveModules: jest.fn().mockResolvedValue(['grooming', 'veterinary']),
}));
jest.mock('../../services/agenda-exception.service', () => ({ getAgendaExceptionForDate: jest.fn() }));
jest.mock('../../services/agenda-capacity.service', () => ({
  prepareCapacity: jest.fn(), getCapacityPolicy: jest.fn(),
}));

const db = require('../../lib/prisma');
const { prepareCapacity, getCapacityPolicy } = require('../../services/agenda-capacity.service');
const { getBusinessHours } = require('../../services/business-config.service');
const { getAgendaExceptionForDate } = require('../../services/agenda-exception.service');
const { generateReply, STEPS } = require('../../services/conversation.service');
const { parseSchedulingHour, extractExplicitSchedulingTerms } = require('../../services/scheduling.service');
const { isSlotAvailable, listAvailableSlotsForDate, findNextAvailableGroomingSlot, suggestAvailableVetSlots } = require('../../services/availability-db.service');
const { getServiceCategory } = require('../../contexts/services');
const { createAppointment } = require('../../services/appointment.service');
const { apiKeyAuth } = require('../../middleware/apiKeyAuth');
const publicRoutes = require('../../routes/public-api.routes');
const app = express().use(express.json()).use('/api/public', apiKeyAuth, publicRoutes);
const tenantId = 'north';
const dateKey = '2026-01-08';
const referenceDate = new Date('2026-01-08T11:00:00Z'); // 06:00 Bogotá
const options = { tenantId, dateKey, referenceDate, serviceType: 'grooming' };
const next = 10 + 40 / 60;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.setSystemTime(referenceDate);
  jest.clearAllMocks();
  db.apiKey.findUnique.mockResolvedValue({ id: 'key', tenantId, tenant: { active: true }, scopes: ['read:availability', 'write:appointments'], revokedAt: null });
  db.clientSession.findUnique.mockResolvedValue({ id: 'session', tenantId, userId: 'owner', tenant: { active: true }, expiresAt: new Date('2026-01-09T11:00:00Z'), revokedAt: null });
  db.appointment.findMany.mockResolvedValue([]);
  getBusinessHours.mockResolvedValue({ thu: { open: '09:00', close: '17:20', active: true } });
  getAgendaExceptionForDate.mockResolvedValue(null);
  getCapacityPolicy.mockResolvedValue({ limit: 1 });
  prepareCapacity.mockResolvedValue({ allows: hour => hour >= 10.5 && hour <= 17 });
});
afterEach(() => jest.useRealTimers());

test('A11 · la lista manual observa la última recepción y hace una sola lectura por día', async () => {
  const slots = await listAvailableSlotsForDate({ ...options, manual: true, serviceId: 'bath', staffId: 'ana' });
  expect(slots[0]).toBe(next);
  expect(slots.at(-1)).toBe(17);
  expect(prepareCapacity).toHaveBeenCalledTimes(1);
  expect(prepareCapacity).toHaveBeenCalledWith(db, expect.objectContaining({ tenantId, dateKey, bucket: 'grooming', serviceId: 'bath', staffId: 'ana' }));
  expect(db.appointment.findMany).not.toHaveBeenCalled();
});

test('A11 · desde las 09:00 los intervalos imposibles dejan libre 10:40, sin saltar a 11:00', async () => {
  const change = { ...options, excludeAppointmentId: 'original' };
  expect(await listAvailableSlotsForDate(change)).toEqual([next]);
  expect(await findNextAvailableGroomingSlot(change)).toEqual({ date: dateKey, hour: next });
  expect(await isSlotAvailable({ ...change, hour: 9 + 20 / 60 })).toBe(false);
  expect(await isSlotAvailable({ ...change, hour: next })).toBe(true);
  expect(await isSlotAvailable({ ...change, hour: 11 })).toBe(false);
  expect(await isSlotAvailable({ ...change, hour: 11, manual: true })).toBe(true);
  for (const [, args] of prepareCapacity.mock.calls) expect(args.excludeAppointmentId).toBe('original');
});

test('A06 · las excepciones, el margen de 30 min y las citas manuales respetan límites distintos', async () => {
  const late = { ...options, referenceDate: new Date('2026-01-08T21:31:00Z') };
  expect(await isSlotAvailable({ ...late, hour: 17 })).toBe(false);
  expect(await isSlotAvailable({ ...late, hour: 17, manual: true })).toBe(true);
  expect(await isSlotAvailable({ ...late, hour: 17 + 20 / 60, manual: true })).toBe(false);
  getAgendaExceptionForDate.mockResolvedValue({ mode: 'closed' });
  expect(await isSlotAvailable({ ...options, hour: next })).toBe(false);
  expect(await listAvailableSlotsForDate({ ...options, manual: true })).toEqual([]);
});

test('A07 · si el cálculo falla se bloquea la reserva y no se retrocede a A6', async () => {
  prepareCapacity.mockRejectedValue(new Error('lectura interrumpida'));
  expect(await isSlotAvailable({ ...options, hour: 9 })).toBe(false);
  expect(await findNextAvailableGroomingSlot(options)).toBeNull();
  expect(await suggestAvailableVetSlots(options)).toEqual({ dateKey, hours: [] });
  expect(db.appointment.findMany).not.toHaveBeenCalled();
});

test.each([
  ['mañana a las 09:20', 9 + 20 / 60],
  ['mañana a las 14:20', 14 + 20 / 60],
  ['mañana a las 09:20 a.m.', 9 + 20 / 60],
  ['mañana a las 2:30 p.m.', 14.5],
])('WhatsApp · la hora explícita se conserva en %s', async (message, hour) => {
  const { timeText } = extractExplicitSchedulingTerms(message, referenceDate);
  expect(await parseSchedulingHour(timeText, tenantId, 'grooming')).toBe(hour);
});

test('WhatsApp · el parser y la disponibilidad anteriores permanecen en el área sin activar', async () => {
  getCapacityPolicy.mockResolvedValue(null);
  prepareCapacity.mockResolvedValue(null);
  expect(await parseSchedulingHour('a las 09:20', tenantId, 'grooming')).toBe(21);
  expect(await listAvailableSlotsForDate(options)).toEqual([9]);
  expect(db.appointment.findMany).toHaveBeenCalledTimes(1);
});

test('WhatsApp · en una reprogramación se ofrece el siguiente inicio factible del día solicitado', async () => {
  const now = new Date('2026-01-07T11:00:00Z');
  const response = await generateReply({
    analysis: { intent: 'schedule_appointment', requested_service: 'bath_grooming', pet_name: 'Luna', pet_type: 'dog' },
    session: { reschedule_appointment_id: 'original' },
    userMessage: 'Mañana a las 09:20',
  }, { now, tenantId });
  expect(response.step).toBe(STEPS.AWAITING_GROOMING_SLOT_CONFIRM);
  expect(response.sessionPatch).toMatchObject({ scheduling_date_key: dateKey, scheduling_hour: next });
  expect(response.reply).toContain('10:40');
  for (const [, args] of prepareCapacity.mock.calls) expect(args).toMatchObject({ tenantId, dateKey, excludeAppointmentId: 'original' });
  expect(createAppointment).not.toHaveBeenCalled();
});

test.each([
  ['veterinary', 'vet', { dateKey, hours: [10.5, 11, 11.5] }],
  ['grooming', 'grooming', { date: dateKey, hour: next }],
])('Portal · %s mantiene el servicio y la identidad al ofrecer y reconfirmar', async (categoryName, bucket, slots) => {
  getServiceCategory.mockResolvedValue({ categoryName });
  const body = { serviceId: 'service', dateKey, tenantId: 'spoof', staffId: 'spoof' };
  const offer = await request(app).post('/api/public/availability/slots').set('Authorization', 'Bearer valid').send(body);
  expect(offer.status).toBe(200);
  expect(offer.body).toEqual({ available: true, slots });
  prepareCapacity.mockResolvedValue({ allows: () => false });
  const booking = await request(app).post('/api/public/appointments')
    .set('Authorization', 'Bearer valid').set('X-Client-Token', 'valid')
    .send({ ...body, hour: slots.hour ?? slots.hours[0], petName: 'Luna', petType: 'dog' });
  expect(booking.status).toBe(409);
  expect(prepareCapacity).toHaveBeenCalledTimes(2);
  for (const [, args] of prepareCapacity.mock.calls) {
    expect(args).toMatchObject({ tenantId, bucket, serviceId: 'service' });
    expect(args.staffId).toBeUndefined();
  }
  expect(createAppointment).not.toHaveBeenCalled();
});
