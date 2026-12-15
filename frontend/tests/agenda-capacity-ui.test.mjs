import { test } from "node:test";
import assert from "node:assert/strict";
import { canEditCapacity, capacityDraft, capacityPayload } from "../lib/agenda-capacity.ts";
import { occupiedHeight, professionalColumn } from "../lib/agenda-display.ts";

const staff = [
  { id: "a", name: "Sol", role: "groomer" },
  { id: "b", name: "Sol", role: "vet" },
  { id: "c", name: "Luz", role: "admin" },
  { id: "d", name: "Julia", role: "receptionist" },
];
const modules = ["grooming", "veterinary", "retail"];

test("solo Administración ve capacidad y una tienda sin atención no la usa", () => {
  for (const role of ["vet", "groomer", "receptionist", undefined]) {
    assert.equal(canEditCapacity(role, modules), false);
  }
  assert.equal(canEditCapacity("admin", ["retail"]), false);
  assert.equal(canEditCapacity("admin", ["vet"]), false);
  assert.equal(canEditCapacity("admin", ["veterinary"]), true);
  assert.equal(canEditCapacity("admin", ["retail", "grooming"]), true);
  assert.deepEqual(capacityDraft({ staff, modules: ["retail"], areas: {} }), []);
});

test("consultar y volver a serializar un establecimiento anterior conserva la agenda compartida", () => {
  const draft = capacityDraft({ staff, modules, areas: {} });
  assert.deepEqual(draft.map(row => row.enabled), [false, false]);
  assert.deepEqual(capacityPayload(draft), { areas: {} });
});

test("peluquería y veterinaria conservan cupos separados, incluso para quien atiende en ambas", () => {
  const draft = capacityDraft({ staff, modules, areas: {} });
  const [hair, vet] = draft;
  assert.deepEqual(hair.staff.map(person => person.id), ["a", "c"]);
  assert.deepEqual(vet.staff.map(person => person.id), ["b", "c"]);
  hair.enabled = true;
  hair.lastStart = "17:00";
  hair.limit = "3";
  hair.staff[1].limit = "2";
  assert.deepEqual(capacityPayload(draft), { areas: {
    grooming: { limit: 3, defaultMinutes: 90, lastStart: "17:00", staffLimits: { c: 2 } },
  } });
  vet.enabled = true;
  assert.deepEqual(capacityPayload(draft).areas.vet, {
    limit: 1, defaultMinutes: 60, lastStart: null, staffLimits: {},
  });
});

test("centros y clínicas conservan límites del área y de sus profesionales tras edición", () => {
  const areas = { vet: { limit: 4, staffLimits: { b: 2 }, defaultMinutes: 45, lastStart: "16:30" } };
  const draft = capacityDraft({ areas, modules: ["veterinary"], staff });
  assert.deepEqual(capacityPayload(draft), { areas });
  draft[0].staff[0].limit = "1";
  assert.deepEqual(capacityPayload(draft).areas.vet.staffLimits, {});
  assert.equal(areas.vet.staffLimits.b, 2);
  draft[0].enabled = false;
  assert.deepEqual(capacityPayload(draft), { areas: {} });
});

test("el calendario representa la duración congelada y mantiene el tamaño anterior si no existe", () => {
  assert.equal(occupiedHeight(90, 60), 90);
  assert.equal(occupiedHeight(45, 120), 90);
  assert.equal(occupiedHeight(null, 60), 54);
  assert.equal(occupiedHeight(undefined, 60), 54);
});

test("dos profesionales con el mismo nombre tienen columnas independientes", () => {
  assert.notEqual(professionalColumn({ staffId: "a", staffName: "Sol" }), professionalColumn({ staffId: "b", staffName: "Sol" }));
  assert.notEqual(professionalColumn({ staffName: null }), professionalColumn({ staffName: "Sin asignar" }));
  assert.equal(professionalColumn({ staffName: null }), "unassigned");
});
