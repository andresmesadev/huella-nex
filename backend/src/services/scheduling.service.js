/**
 * Orquestación de agenda entre conversación y disponibilidad (PostgreSQL).
 * Logs con prefijo [scheduling].
 *
 * Entregable 6.2 (Fase 6) — Agenda Multi-Establecimiento: `resolveVetScheduling`/
 * `resolveGroomingScheduling` reciben ahora un `tenantId` opcional, usado
 * únicamente para leer `Tenant.businessHours` (vía `business-config.service.js`,
 * mismo patrón de 4.3) y aplicarlo como fuente real de horario de atención.
 * Sin `tenantId`, el comportamiento es exactamente el legado de siempre.
 */

const {
  isBusinessDay,
  isWithinBusinessHours,
  toDateKey,
  addOneDay,
  SERVICE_TYPES,
} = require("./availability.service");

const {
  getZonedYearMonthDay,
  dateKeyFromParts,
  getDayOfWeekFromKey,
} = require("../lib/timezone");

const availabilityDb = require("./availability-db.service");
const { getCapacityPolicy } = require("./agenda-capacity.service");
const prisma = require("../lib/prisma");
const { getBusinessHours } = require("./business-config.service");
const { getAgendaExceptionForDate } = require("./agenda-exception.service");

const normalizeText = (text) => {
  if (typeof text !== "string") {
    return "";
  }
  return text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
};

const detectHumanEscalation = (text) => {
  const n = normalizeText(text);
  if (!n) return false;

  const lina =
    n.includes("lina") &&
    (n.includes("hablar") || n.includes("quiero") || n.includes("contacto"));
  const urgent = n.includes("urgente");
  const onlyThatHour =
    n.includes("solo puedo") && n.includes("esa hora");

  const hit = lina || urgent || onlyThatHour;
  if (hit) {
    console.log("[scheduling] Escalación a humano detectada:", n.slice(0, 80));
  }
  return hit;
};

const formatHourAmPm = (hour) => {
  const h = Number(hour);
  if (!Number.isFinite(h)) return String(hour);
  const minutes = Math.round(h * 60);
  const wholeHour = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${wholeHour % 12 || 12}${remainder ? ":" + String(remainder).padStart(2, "0") : ""}${wholeHour < 12 ? "am" : "pm"}`;
};

const formatRelativeDayLabel = (dateKey, referenceDate = new Date()) => {
  const today = toDateKey(referenceDate);
  if (dateKey === today) return "hoy";
  if (dateKey === addOneDay(today)) return "mañana";
  return dateKey;
};

/** JS getDay(): 0=domingo … 6=sábado */
const WEEKDAY_TO_JS = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
};

const MONTH_NAME_TO_INDEX = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
};

const logParsedDate = (input, result) => {
  console.log("[scheduling] Parsed date:", {
    input: String(input),
    result,
  });
  return result;
};

const logFailedDate = (input) => {
  console.log(
    "[scheduling] Failed parsing date:",
    input == null ? input : String(input)
  );
  return null;
};

const localRefParts = (ref) => getZonedYearMonthDay(ref);

const keyFromLocalParts = (y, monthIndex, day) =>
  dateKeyFromParts(y, monthIndex, day);

const parseExplicitYear = (raw) => {
  if (raw == null || raw === "") {
    return null;
  }
  let y = parseInt(String(raw), 10);
  if (!Number.isFinite(y)) {
    return null;
  }
  if (y < 100) {
    y += 2000;
  }
  return y;
};

const bumpYearIfPast = (y, monthIndex, day, ref) => {
  const key = dateKeyFromParts(y, monthIndex, day);
  if (!key) {
    return y;
  }

  const refKey = toDateKey(ref);
  if (key < refKey) {
    return y + 1;
  }

  return y;
};

const nextWeekdayKey = (weekdayName, ref) => {
  const target = WEEKDAY_TO_JS[weekdayName];
  if (target === undefined) {
    return null;
  }

  const refKey = toDateKey(ref);
  if (!refKey) {
    return null;
  }

  const refDay = getDayOfWeekFromKey(refKey);
  let daysAhead = (target - refDay + 7) % 7;
  if (daysAhead === 0) {
    daysAhead = 7;
  }

  let cursor = refKey;
  for (let i = 0; i < daysAhead; i += 1) {
    cursor = addOneDay(cursor);
  }

  return cursor;
};

/**
 * Fechas en lenguaje natural (timezone America/Bogota).
 * @returns {string|null} YYYY-MM-DD
 */
const parseDateToKey = (dateText, referenceDate = new Date()) => {
  if (!dateText || typeof dateText !== "string") {
    return logFailedDate(dateText);
  }

  const trimmed = dateText.trim();
  if (!trimmed) {
    return logFailedDate(trimmed);
  }

  const ref = referenceDate instanceof Date ? referenceDate : new Date();
  const { y: refY, m: refM, d: refD } = localRefParts(ref);

  const iso = trimmed.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) {
    return logParsedDate(trimmed, iso[1]);
  }

  const n = normalizeText(trimmed);

  if (/\bhoy\b/.test(n)) {
    return logParsedDate(trimmed, toDateKey(ref));
  }

  if (/\bmanana\b/.test(n)) {
    return logParsedDate(
      trimmed,
      keyFromLocalParts(refY, refM, refD + 1)
    );
  }

  const dayMonthWord = n.match(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+(\d{2,4}))?\b/
  );
  if (dayMonthWord) {
    const day = parseInt(dayMonthWord[1], 10);
    const monthIndex = MONTH_NAME_TO_INDEX[dayMonthWord[2]];
    let year = parseExplicitYear(dayMonthWord[3]) ?? refY;
    if (dayMonthWord[3] == null) {
      year = bumpYearIfPast(year, monthIndex, day, ref);
    }
    const key = keyFromLocalParts(year, monthIndex, day);
    if (key) {
      return logParsedDate(trimmed, key);
    }
    return logFailedDate(trimmed);
  }

  const slashMatch = n.match(
    /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/
  );
  if (slashMatch) {
    const day = parseInt(slashMatch[1], 10);
    const monthIndex = parseInt(slashMatch[2], 10) - 1;
    let year = parseExplicitYear(slashMatch[3]) ?? refY;
    if (slashMatch[3] == null) {
      year = bumpYearIfPast(year, monthIndex, day, ref);
    }
    const key = keyFromLocalParts(year, monthIndex, day);
    if (key) {
      return logParsedDate(trimmed, key);
    }
    return logFailedDate(trimmed);
  }

  // Una fecha concreta tiene prioridad sobre el día de la semana. En
  // "lunes 12 de octubre", interpretar primero "lunes" ofrecía el lunes
  // próximo en vez del 12 de octubre solicitado por el cliente.
  const weekdayMatch = n.match(
    /\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/
  );
  if (weekdayMatch) {
    const key = nextWeekdayKey(weekdayMatch[1], ref);
    if (key) {
      return logParsedDate(trimmed, key);
    }
    return logFailedDate(trimmed);
  }

  const dayOnlyMatch = n.match(/\b(?:el\s+)?(\d{1,2})\b/);
  if (dayOnlyMatch) {
    const day = parseInt(dayOnlyMatch[1], 10);
    if (day >= 1 && day <= 31) {
      let monthIndex = refM;
      let year = refY;
      if (day < refD) {
        monthIndex += 1;
        if (monthIndex > 11) {
          monthIndex = 0;
          year += 1;
        }
      }
      const key = keyFromLocalParts(year, monthIndex, day);
      if (key) {
        return logParsedDate(trimmed, key);
      }
    }
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const key = toDateKey(parsed);
    if (key) {
      return logParsedDate(trimmed, key);
    }
  }

  return logFailedDate(trimmed);
};

const parseTimeToHour = (timeText) => {
  if (timeText == null || timeText === "") {
    return null;
  }

  const raw = String(timeText).trim().toLowerCase();
  const s = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  const withMeridiem = s.match(
    /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/
  );
  if (withMeridiem) {
    let h = parseInt(withMeridiem[1], 10);
    const minutes = Number(withMeridiem[2] ?? 0);
    if (h < 1 || h > 12 || minutes > 59) return null;
    const mer = withMeridiem[3].replace(/\./g, "");
    if (mer.startsWith("p")) {
      if (h !== 12) h += 12;
    } else if (mer.startsWith("a")) {
      if (h === 12) h = 0;
    }
    return h + minutes / 60;
  }

  const hm = s.match(/^(\d{1,2}):(\d{2})$/);
  if (hm) {
    const hours = Number(hm[1]), minutes = Number(hm[2]);
    return hours < 24 && minutes < 60 ? hours + minutes / 60 : null;
  }

  const digits = s.match(/(\d{1,2})/);
  if (!digits) {
    return null;
  }

  let h = parseInt(digits[1], 10);
  if (h >= 0 && h <= 23 && h >= 13) {
    return h;
  }

  if (h >= 10 && h <= 12) {
    return h;
  }

  if (h >= 1 && h <= 9) {
    return h + 12;
  }

  return h;
};

// ADR 036. Interpretar la hora exacta en la rejilla de capacidad, incluso
// cuando extractExplicitSchedulingTerms conserva el prefijo «a las» o
// recorta el último punto de «a.m.». Fuera de esa área sigue el parser A6.
async function parseSchedulingHour(timeText, tenantId, bucket) {
  const legacy = parseTimeToHour(timeText);
  if (!tenantId || !bucket || typeof timeText !== "string") return legacy;
  const match = timeText.trim().match(/^(?:a\s+las\s+)?(\d{1,2}:\d{2})\s*(?:([ap])\.?\s*m\.?)?$/i);
  if (!match) return legacy;
  const precise = parseTimeToHour(match[1] + (match[2] ? match[2] + "m" : ""));
  if (precise === legacy) return legacy;
  return await getCapacityPolicy(prisma, tenantId, bucket) ? precise : legacy;
}

/**
 * Extrae únicamente fecha/hora que el cliente escribió en este turno. Evita
 * que una fecha u hora guardada en sesión prevalezca sobre una instrucción
 * nueva, como "sábado a las 4 pm".
 */
const extractExplicitSchedulingTerms = (text, referenceDate = new Date()) => {
  const raw = typeof text === "string" ? text.trim() : "";
  const normalized = normalizeText(raw);
  if (!raw || !normalized) return { dateText: null, timeText: null };

  const hasDate = /\b(hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.test(normalized) ||
    /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.test(normalized) ||
    /\b\d{1,2}\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/.test(normalized) ||
    /\b\d{4}-\d{2}-\d{2}\b/.test(normalized);
  // Entregar solo la expresión horaria: parseTimeToHour sobre la frase
  // completa tomaba antes el día 28 como si fuera la hora 28.
  const timeMatch = normalized.match(/\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/) ||
    normalized.match(/\ba\s+las\s+\d{1,2}(?::\d{2})?\b/) ||
    normalized.match(/\b\d{1,2}:\d{2}\b/);

  return {
    dateText: hasDate && parseDateToKey(raw, referenceDate) ? raw : null,
    timeText: timeMatch && parseTimeToHour(timeMatch[0]) !== null ? timeMatch[0] : null,
  };
};

const isVetLikeService = (service) =>
  service === "veterinary_consultation" ||
  service === "medication" ||
  service === "general_appointment";

/**
 * Disponibilidad veterinaria usando PostgreSQL.
 */
const resolveVetScheduling = async ({
  dateText,
  timeText,
  referenceDate = new Date(),
  awaitingStepConstant,
  confirmationStepConstant,
  tenantId,
  excludeAppointmentId,
}) => {
  console.log("[Scheduling] Using DB availability");

  const dateKey = parseDateToKey(dateText, referenceDate);
  const hour = await parseSchedulingHour(timeText, tenantId, SERVICE_TYPES.VET);

  console.log("[scheduling] resolveVetScheduling:", {
    dateText,
    timeText,
    dateKey,
    hour,
  });

  if (!dateKey || hour === null || Number.isNaN(hour)) {
    console.log("[scheduling] Fecha u hora no parseable → seguir flujo normal");
    return null;
  }

  let businessHours = null;
  let exception = null;
  try {
    businessHours = await getBusinessHours(tenantId);
  } catch (error) {
    console.error("[scheduling] Fallo leyendo configuración del establecimiento:", error.message);
    return { reply: "En este momento no pude confirmar el horario 😔 ¿Podrías intentar de nuevo en unos minutos?", step: awaitingStepConstant };
  }

  try {
    exception = await getAgendaExceptionForDate(tenantId, dateKey, SERVICE_TYPES.VET);
  } catch (error) {
    console.error("[scheduling] Fallo leyendo excepciones de agenda, se bloquea la reserva:", error.message);
    return { reply: "En este momento no pude confirmar la disponibilidad 😔 ¿Podrías intentar de nuevo en unos minutos?", step: awaitingStepConstant };
  }

  if (!isBusinessDay(dateKey, businessHours, SERVICE_TYPES.VET, exception)) {
    console.log("[scheduling] CASO 3: día no hábil", dateKey);
    return {
      reply: "Ese día no tenemos atención 😔 ¿Qué otro día te queda bien?",
      step: awaitingStepConstant,
    };
  }

  if (!isWithinBusinessHours(SERVICE_TYPES.VET, hour, dateKey, businessHours, exception)) {
    console.log("[scheduling] Hora fuera de horario vet:", hour);
    return {
      reply: "Ese horario está fuera de nuestra atención para ese día 😊 ¿Qué otra hora te viene bien?",
      step: awaitingStepConstant,
    };
  }

  const available = await availabilityDb.isSlotAvailable({
    dateKey,
    hour,
    serviceType: SERVICE_TYPES.VET,
    tenantId,
    referenceDate,
    excludeAppointmentId,
  });

  if (available) {
    const dayLabel = formatRelativeDayLabel(dateKey, referenceDate);
    const timeLabel = formatHourAmPm(hour);
    console.log("[Scheduling] Real slot found:", { dateKey, hour });
    return {
      reply: `Perfecto, ${dayLabel} a las ${timeLabel} está disponible ✅ ¿Confirmamos la cita?`,
      step: confirmationStepConstant,
      sessionPatch: {
        scheduling_date_key: dateKey,
        scheduling_hour: hour,
      },
    };
  }

  const { hours: alternatives } = await availabilityDb.suggestAvailableVetSlots({
    dateKey,
    requestedHour: hour,
    limit: 3,
    tenantId,
    referenceDate,
    excludeAppointmentId,
  });

  console.log("[Scheduling] Real alternatives found:", alternatives);

  if (alternatives.length === 0) {
    return {
      reply: "Esa hora ya está ocupada 😔 ¿Te sirve otro día u horario?",
      step: awaitingStepConstant,
    };
  }

  const altList = alternatives.map((h) => formatHourAmPm(h)).join(", ");

  return {
    reply: `Esa hora ya está ocupada 😔 Tenemos disponible a las ${altList}. ¿Alguna te sirve?`,
    step: awaitingStepConstant,
  };
};

/**
 * Próximo turno grooming desde PostgreSQL.
 */
const resolveGroomingScheduling = async ({
  dateText,
  timeText,
  referenceDate = new Date(),
  awaitingStepConstant,
  confirmationStepConstant,
  tenantId,
  excludeAppointmentId,
}) => {
  console.log("[Scheduling] Using DB availability (grooming)");

  const dateKey = parseDateToKey(dateText, referenceDate);
  const hour = await parseSchedulingHour(timeText, tenantId, SERVICE_TYPES.GROOMING);

  if (!dateKey || hour === null || Number.isNaN(hour)) {
    return null;
  }

  let businessHours = null;
  let exception = null;
  try {
    businessHours = await getBusinessHours(tenantId);
  } catch (error) {
    console.error("[scheduling] Fallo leyendo configuración del establecimiento:", error.message);
    return { reply: "En este momento no pude confirmar el horario de peluquería 😔 ¿Podrías intentar de nuevo en unos minutos?", step: awaitingStepConstant };
  }

  try {
    exception = await getAgendaExceptionForDate(tenantId, dateKey, SERVICE_TYPES.GROOMING);
  } catch (error) {
    console.error("[scheduling] Fallo leyendo excepciones de agenda, se bloquea la reserva:", error.message);
    return { reply: "En este momento no pude confirmar la disponibilidad 😔 ¿Podrías intentar de nuevo en unos minutos?", step: awaitingStepConstant };
  }

  if (!isBusinessDay(dateKey, businessHours, SERVICE_TYPES.GROOMING, exception)) {
    return {
      reply:
        "Ese día no tenemos atención 😔\n¿Deseas otro horario?",
      step: awaitingStepConstant,
    };
  }

  if (!isWithinBusinessHours(SERVICE_TYPES.GROOMING, hour, dateKey, businessHours, exception)) {
    return {
      reply:
        "Ese horario está fuera del horario de peluquería para ese día 😊\n¿Qué otra hora te viene bien?",
      step: awaitingStepConstant,
    };
  }

  const available = await availabilityDb.isSlotAvailable({
    dateKey,
    hour,
    serviceType: SERVICE_TYPES.GROOMING,
    tenantId,
    referenceDate,
    excludeAppointmentId,
  });

  if (available) {
    const dayLabel = formatRelativeDayLabel(dateKey, referenceDate);
    const timeLabel = formatHourAmPm(hour);
    return {
      reply: `¡Perfecto! 😊 Tenemos disponibilidad ${dayLabel} a las ${timeLabel}. ¿Confirmamos la cita?`,
      step: confirmationStepConstant,
      sessionPatch: {
        scheduling_date_key: dateKey,
        scheduling_hour: hour,
      },
    };
  }

  return {
    reply:
      "No tenemos disponibilidad a esa hora 😔\n¿Te sirve otro día u horario?",
    step: awaitingStepConstant,
    ...(tenantId && await getCapacityPolicy(prisma, tenantId, SERVICE_TYPES.GROOMING) ? { retryDateText: dateText } : {}),
  };
};

module.exports = {
  detectHumanEscalation,
  resolveVetScheduling,
  resolveGroomingScheduling,
  parseDateToKey,
  parseTimeToHour,
  parseSchedulingHour,
  extractExplicitSchedulingTerms,
  formatHourAmPm,
  formatRelativeDayLabel,
};
