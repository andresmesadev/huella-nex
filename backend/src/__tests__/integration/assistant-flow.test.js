// Real adapter + real conversation rules + real session cache; only external I/O is mocked.
jest.mock("../../lib/prisma", () => ({ conversation: { update: jest.fn().mockResolvedValue({}) } }));
jest.mock("../../services/openai.service", () => ({ analyzeMessage: jest.fn(), generateReply: jest.fn() }));
jest.mock("../../services/user.service", () => ({ findOrCreateUser: jest.fn().mockResolvedValue({ id: "owner", tenantId: "tenant", name: "Andrés" }), updateUserNameIfMissing: jest.fn() }));
jest.mock("../../services/pet.service", () => ({ getUserPets: jest.fn().mockResolvedValue([{ name: "Akiles", type: "dog" }]), findPetByNameAndOwner: jest.fn().mockResolvedValue(null), resolveAppointmentPetName: jest.fn(async name => name) }));
jest.mock("../../services/tenant.service", () => ({ getTenantByPhone: jest.fn().mockResolvedValue({ id: "tenant", active: true }) }));
jest.mock("../../services/appointment.service", () => ({ ...jest.requireActual("../../services/appointment.service"), createAppointment: jest.fn(async data => ({ ...data, id: "new" })), cancelAppointment: jest.fn(), checkAppointmentConflict: jest.fn().mockResolvedValue(false), getUserAppointments: jest.fn().mockResolvedValue([]) }));
jest.mock("../../services/availability-db.service", () => ({ findNextAvailableGroomingSlot: jest.fn().mockResolvedValue({ date: "2026-10-13", hour: 11 }), listAvailableSlotsForDate: jest.fn().mockResolvedValue([13]), isSlotAvailable: jest.fn().mockResolvedValue(true), suggestAvailableVetSlots: jest.fn().mockResolvedValue({ hours: [14] }) }));
jest.mock("../../services/business-config.service", () => ({ getBusinessHours: jest.fn().mockResolvedValue(null) }));
jest.mock("../../services/conversation-persistence.service", () => ({ findOrCreateConversation: jest.fn(), saveMessage: jest.fn().mockResolvedValue({}), findMessageByExternalId: jest.fn().mockResolvedValue(null), getConversationMessages: jest.fn().mockResolvedValue([]), syncConversationState: jest.fn().mockImplementation(id => require("../../services/memory.service").flushConversationSession(id)) }));
const memory = require("../../services/memory.service");
const persistence = require("../../services/conversation-persistence.service");
const ai = require("../../services/openai.service");
const appointments = require("../../services/appointment.service");
const availability = require("../../services/availability-db.service");
const { processIncomingMessage } = require("../../services/whatsapp.service");
const { STEPS } = require("../../services/domain/booking-steps");
const PHONE = "test-owner";
let serial = 0;
const body = message => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "line" }, messages: [{ id: `test-${++serial}`, from: PHONE, type: "text", text: { body: message } }] } }] }] });
const start = session => {
  const conversation = { id: `conversation-${++serial}`, tenantId: "tenant", status: "activa", step: session.step, intent: "schedule_appointment", sessionData: session };
  memory.hydrateSessionFromConversation(PHONE, conversation);
  persistence.findOrCreateConversation.mockResolvedValue(conversation);
};
beforeEach(() => {
  jest.clearAllMocks();
  availability.isSlotAvailable.mockResolvedValue(true);
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
  jest.setSystemTime(new Date("2026-10-10T16:50:00Z"));
  ai.analyzeMessage.mockResolvedValue({ intent: "other" });
});
afterEach(() => jest.useRealTimers());
const grooming = { step: STEPS.AWAITING_GROOMING_SLOT_CONFIRM, pet_name: "Matías", pet_type: "dog", requested_service: "bath_grooming", scheduling_date_key: "2026-10-13", scheduling_hour: 11 };
test("a concurrent booking takes the last place during WhatsApp confirmation", async () => {
  const { SlotAlreadyBookedError } = require("../../services/errors/slot-already-booked.error");
  start({ ...grooming, step: STEPS.AWAITING_CONFIRMATION });
  appointments.createAppointment.mockRejectedValueOnce(new SlotAlreadyBookedError({ capacity: true }));
  const answer = await processIncomingMessage(body("Sí, confirmo"));
  expect(appointments.createAppointment).toHaveBeenCalledTimes(1);
  expect(answer.appointment).toBeNull();
  expect(answer.session).toMatchObject({ step: STEPS.AWAITING_DATE_TIME, scheduling_hour: null, scheduling_date_key: null });
  expect(answer.reply).toContain("ya no está disponible");
});
test.each(["Si acepto a las 11", "Sí, acepto las 11:00", "Sí, acepto el martes 13 de octubre a las 11"])("accepting the offered slot with its time does not repeat the offer: %s", async text => {
  start(grooming);
  const answer = await processIncomingMessage(body(text));
  expect(answer.session.step).toBe(STEPS.AWAITING_DOMICILIO);
  expect(answer.session.scheduling_date_key).toBe("2026-10-13");
  expect(answer.session.scheduling_hour).toBe(11);
  expect(answer.reply).toMatch(/traes|recojamos/i);
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
test("accepting a different hour must not bypass the grooming slot proposal", async () => {
  start(grooming);
  const answer = await processIncomingMessage(body("Sí, acepto a las 12"));
  expect(answer.session.step).not.toBe(STEPS.AWAITING_DOMICILIO);
  expect(answer.session.step).not.toBe(STEPS.COMPLETED);
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
test("an explicit refusal of the grooming offer is acknowledged without repeating it", async () => {
  start(grooming);
  const answer = await processIncomingMessage(body("No confirmo la cita"));
  expect(answer.session.step).toBe(STEPS.AWAITING_GROOMING_SLOT_CONFIRM);
  expect(answer.reply).toContain("no he agendado");
  expect(answer.reply).not.toContain("¿Te queda bien");
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
test("actual incident: availability question keeps Matías grooming draft, not Akiles vet appointments", async () => {
  start(grooming);
  ai.analyzeMessage.mockResolvedValue({ intent: "query_appointments" });
  const answer = await processIncomingMessage(body("¿Para hoy ya no hay?"));
  expect(answer.session.pet_name).toBe("Matías");
  expect(answer.session.requested_service).toBe("bath_grooming");
  expect(answer.session.scheduling_date_key).toBe("2026-10-10");
  expect(answer.session.scheduling_hour).toBe(13);
  expect(appointments.getUserAppointments).not.toHaveBeenCalled();
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
test("a new grooming request without the word cita cannot reuse an unregistered pet's old species", async () => {
  start({ ...grooming, pet_type: "other" });
  ai.analyzeMessage.mockResolvedValue({ intent: "schedule_appointment", pet_name: "Matías", pet_type: "other", requested_service: "bath_grooming", date: "2026-10-13" });
  const answer = await processIncomingMessage(body("Quiero peluquería para Matías el martes 13 de octubre"));
  expect(answer.session.step).toBe(STEPS.AWAITING_PET_TYPE);
  expect(answer.session.pet_name).toBe("Matías");
  expect(answer.session.pet_type).toBeNull();
  expect(answer.session.scheduling_date_key).toBeNull();
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
test("grooming pickup is reviewed first and only saved after explicit final consent", async () => {
  start(grooming);
  await processIncomingMessage(body("Si acepto a las 11"));
  expect(memory.getSession(PHONE, "tenant").step).toBe(STEPS.AWAITING_DOMICILIO);
  await processIncomingMessage(body("Quiero que lo recojan en casa"));
  expect(memory.getSession(PHONE, "tenant").step).toBe(STEPS.AWAITING_DOMICILIO_ADDRESS);
  const unclear = await processIncomingMessage(body("No sé todavía"));
  expect(unclear.session.step).toBe(STEPS.AWAITING_DOMICILIO_ADDRESS);
  const review = await processIncomingMessage(body("Calle 10 # 20-30"));
  expect(review.reply).toContain("Aún no está guardada");
  expect(review.reply).toContain("Calle 10 # 20-30");
  expect(appointments.createAppointment).not.toHaveBeenCalled();
  const saved = await processIncomingMessage(body("Sí, confirmo"));
  expect(appointments.createAppointment).toHaveBeenCalledTimes(1);
  expect(saved.reply).toContain("Dirección de recogida: Calle 10 # 20-30");
});
test.each(["No confirmo", "Necesito saber cuánto cuesta", "No estoy de acuerdo"])("negative or question %s cannot reserve", async text => {
  start({ ...grooming, step: STEPS.AWAITING_CONFIRMATION });
  const answer = await processIncomingMessage(body(text));
  expect(appointments.createAppointment).not.toHaveBeenCalled();
  expect(answer.session.pet_name).toBe("Matías");
});
test("refusing the final pickup review preserves it without creating a booking or repeating the slot offer", async () => {
  start({ ...grooming, step: STEPS.AWAITING_CONFIRMATION, domicilio: true, domicilio_address: "Calle 10 #20-30" });
  const answer = await processIncomingMessage(body("No confirmo la cita"));
  expect(answer.session.step).toBe(STEPS.AWAITING_CONFIRMATION);
  expect(answer.session.domicilio_address).toBe("Calle 10 #20-30");
  expect(answer.reply).toContain("no he agendado");
  expect(answer.reply).not.toContain("¿Te queda bien");
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
test("correction to another pet invalidates proposal and asks species, never silently assumes history", async () => {
  start({ ...grooming, pet_name: "Akiles" });
  ai.analyzeMessage.mockResolvedValue({ intent: "schedule_appointment", pet_name: "Matías", pet_type: "dog", requested_service: "bath_grooming" });
  const answer = await processIncomingMessage(body("Sí, pero para Matías"));
  expect(answer.session.step).toBe(STEPS.AWAITING_PET_TYPE);
  expect(answer.session.pet_name).toBe("Matías");
  expect(answer.session.scheduling_date_key).toBeNull();
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
test("state failure after reservation is persisted must go to review, never invite a duplicate confirmation", async () => {
  start({ ...grooming, step: STEPS.AWAITING_CONFIRMATION, domicilio: false });
  persistence.syncConversationState.mockRejectedValueOnce(new Error("snapshot unavailable"));
  await expect(processIncomingMessage(body("Sí, confirmo"))).rejects.toMatchObject({ operationAccepted: true });
  expect(appointments.createAppointment).toHaveBeenCalledTimes(1);
  expect(persistence.syncConversationState).toHaveBeenCalledTimes(1);
});
test("a pet correction during reschedule cannot silently move the original pet's appointment", async () => {
  start({ ...grooming, pet_name: "Akiles", reschedule_appointment_id: "original" });
  ai.analyzeMessage.mockResolvedValue({ intent: "schedule_appointment", pet_name: "Matías", requested_service: "bath_grooming" });
  const answer = await processIncomingMessage(body("Sí, pero para Matías"));
  expect(answer.reply).toContain("original sigue reservada");
  expect(answer.session.pet_name).toBe("Akiles");
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});

test.each(["reschedule_appointment", "other", "greeting"])("a rescheduling destination reaches availability despite model intent %s", async intent => {
  start({ step: null });
  appointments.getUserAppointments.mockResolvedValueOnce([{ id: "original", userId: "owner", tenantId: "tenant", petName: "Akiles", petType: "dog", serviceType: "vet", date: new Date("2026-10-13T17:00:00Z"), status: "confirmed" }]);
  const selected = await processIncomingMessage(body("Quiero reprogramar la cita veterinaria de Akiles del martes 13 de octubre"));
  expect(selected.session.reschedule_appointment_id).toBe("original");
  expect(selected.session.step).toBe(STEPS.AWAITING_DATE_TIME);
  ai.analyzeMessage.mockResolvedValue({ intent });
  availability.isSlotAvailable.mockResolvedValueOnce(false);
  const rejected = await processIncomingMessage(body("El martes 13 de octubre a las 13:00"));
  expect(availability.isSlotAvailable).toHaveBeenCalledWith(expect.objectContaining({ dateKey: "2026-10-13", hour: 13, excludeAppointmentId: "original" }));
  expect(rejected.session.reschedule_appointment_id).toBe("original");
  expect(rejected.session.step).toBe(STEPS.AWAITING_DATE_TIME);
  expect(rejected.reply).toMatch(/ocupad|disponib|no hay/i);
  expect(rejected.reply).not.toContain("Soy Lina");
  expect(rejected.reply).toContain("Tu cita original sigue reservada");
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});

test.each(["Si por favor", "Sí, confirmo, gracias"])("polite confirmation saves the reviewed pet once: %s", async text => {
  start({ step: STEPS.AWAITING_CONFIRMATION, pet_name: "Akiles", pet_type: "dog", requested_service: "veterinary_consultation", scheduling_date_key: "2026-10-13", scheduling_hour: 12, domicilio: false });
  const answer = await processIncomingMessage(body(text));
  expect(appointments.createAppointment).toHaveBeenCalledTimes(1);
  expect(answer.session.step).toBe(STEPS.COMPLETED);
});

test.each(["Sí por favor, pero para Matías", "Sí por favor, cuánto cuesta", "No, por favor", "Sí por favor a las 13"])("polite wording cannot authorize a correction or question: %s", async text => {
  start({ step: STEPS.AWAITING_CONFIRMATION, pet_name: "Akiles", pet_type: "dog", requested_service: "veterinary_consultation", scheduling_date_key: "2026-10-13", scheduling_hour: 12, domicilio: false });
  await processIncomingMessage(body(text));
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});

const originalVet = { id: "original", userId: "owner", tenantId: "tenant", petName: "Akiles", petType: "dog", serviceType: "vet", date: new Date("2026-10-13T17:00:00Z"), status: "confirmed" };
const otherVet = { ...originalVet, id: "other", petName: "Matías", date: new Date("2026-10-13T18:00:00Z") };
const rescheduling = { step: STEPS.AWAITING_DATE_TIME, pet_name: "Akiles", pet_type: "dog", requested_service: "veterinary_consultation", reschedule_appointment_id: "original", management_resume_step: null };

test("actual cleanup incident: cancelling the original ends rescheduling and allows the other pet's cancellation", async () => {
  start(rescheduling);
  appointments.getUserAppointments.mockResolvedValue([originalVet, otherVet]);
  await processIncomingMessage(body("Cancela mi cita veterinaria de Akiles del martes 13 de octubre a las 12:00"));
  appointments.cancelAppointment.mockResolvedValue({ ...originalVet, status: "cancelled" });
  const cancelled = await processIncomingMessage(body("Sí, cancela esa cita"));
  expect(cancelled.session.reschedule_appointment_id).toBeNull();
  expect(cancelled.session.step).toBeNull();
  appointments.getUserAppointments.mockResolvedValue([otherVet]);
  ai.analyzeMessage.mockResolvedValue({ intent: "cancel_appointment", pet_name: "Matías", requested_service: "veterinary_consultation" });
  const next = await processIncomingMessage(body("Cancela mi cita veterinaria de Matías del martes 13 de octubre a las 13:00"));
  expect(next.session.step).toBe(STEPS.AWAITING_MANAGEMENT_CONFIRM);
  expect(next.session.management_appointment_id).toBe("other");
  expect(appointments.cancelAppointment).toHaveBeenCalledTimes(1);
  expect(appointments.cancelAppointment).toHaveBeenCalledWith("owner", "original", "tenant");
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});

test.each([true, false])("an explicit cancellation of another pet routes to management despite an old rescheduling selection (active=%s)", async active => {
  start({ ...rescheduling, step: active ? STEPS.AWAITING_DATE_TIME : null });
  appointments.getUserAppointments.mockResolvedValue(active ? [originalVet, otherVet] : [otherVet]);
  ai.analyzeMessage.mockResolvedValue({ intent: "cancel_appointment", pet_name: "Matías", requested_service: "veterinary_consultation" });
  const review = await processIncomingMessage(body("Cancela mi cita veterinaria de Matías del martes 13 de octubre a las 13:00"));
  expect(review.session.step).toBe(STEPS.AWAITING_MANAGEMENT_CONFIRM);
  expect(review.session.management_appointment_id).toBe("other");
  expect(review.reply).not.toContain("Cambiar mascota o servicio");
  expect(review.session.reschedule_appointment_id).toBe(active ? "original" : null);
  if (active) expect(review.session.pet_name).toBe("Akiles");
  expect(appointments.cancelAppointment).not.toHaveBeenCalled();
  const rejected = await processIncomingMessage(body("No, conservarla"));
  expect(appointments.cancelAppointment).not.toHaveBeenCalled();
  expect(rejected.session.reschedule_appointment_id).toBe(active ? "original" : null);
  expect(rejected.session.step).toBe(active ? STEPS.AWAITING_DATE_TIME : null);
  // Repeating the explicit order still requires consent for the exact target.
  await processIncomingMessage(body("Cancela mi cita veterinaria de Matías del martes 13 de octubre a las 13:00"));
  appointments.cancelAppointment.mockResolvedValue({ ...otherVet, status: "cancelled" });
  const cancelled = await processIncomingMessage(body("Sí, cancela esa cita"));
  expect(appointments.cancelAppointment).toHaveBeenCalledTimes(1);
  expect(appointments.cancelAppointment).toHaveBeenCalledWith("owner", "other", "tenant");
  expect(cancelled.session.reschedule_appointment_id).toBe(active ? "original" : null);
  if (active) expect(cancelled.session.pet_name).toBe("Akiles");
  expect(appointments.createAppointment).not.toHaveBeenCalled();
});
