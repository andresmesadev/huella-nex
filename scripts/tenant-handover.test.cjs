const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { Prisma } = require('../node_modules/@prisma/client');
const { buildTenantHandover, validateSchema, validateReferences, writeHandover, verifyHandover } = require('./tenant-handover.cjs');

test('schema review covers the generated client and rejects new models/fields before exporting', () => {
  validateSchema();
  const models = structuredClone(Prisma.dmmf.datamodel.models);
  assert.throws(() => validateSchema([...models, { name: 'UnreviewedSecret' }]), /SCHEMA_REVIEW/);
  models.find(m => m.name === 'Staff').fields.push({ name: 'newSecret', kind: 'scalar' });
  assert.throws(() => validateSchema(models), /FIELD_REVIEW/);
});
test('exported relations cannot refer to another tenant or an omitted parent', () => {
  const records = { Tenant: [{ id: 'a' }], Staff: [{ id: 'own', tenantId: 'a' }], User: [{ id: 'owner', tenantId: 'a' }], Appointment: [{ id: 'visit', tenantId: 'a', staffId: 'own', userId: 'owner' }] };
  validateReferences(records);
  records.Tenant[0].agendaCapacity = { vet: { staffLimits: { own: 2 } } };
  validateReferences(records);
  records.Tenant[0].agendaCapacity.vet.staffLimits.foreign = 1;
  assert.throws(() => validateReferences(records), /FOREIGN_OR_MISSING_REFERENCE/);
  delete records.Tenant[0].agendaCapacity;
  records.Appointment[0].staffId = 'foreign';
  assert.throws(() => validateReferences(records), /FOREIGN_OR_MISSING_REFERENCE/);
  assert.throws(() => validateReferences({
    Tenant: [{ id: 'a' }], FixedExpense: [],
    Expense: [{ id: 'payment', tenantId: 'a', fixedExpenseId: 'foreign-schedule' }],
  }), /FOREIGN_OR_MISSING_REFERENCE/);
});
test('verified case is mandatory and export snapshot is repeatable-read and read-only', async () => {
  await assert.rejects(buildTenantHandover({}, { tenantId: 't', caseId: 'invalid', operator: 'QA', verifiedChannel: 'new-email' }), /VERIFIED_CASE/);
  const archivedAt = '2026-11-18T20:00:00.000Z';
  const fixedExpenseDueOn = '2026-12-15T00:00:00.000Z';
  const fixtures = {
    Tenant: [{ id: 't', agendaCapacity: { vet: { limit: 2, defaultMinutes: 60, lastStart: null, staffLimits: {} } } }],
    Appointment: [{ id: 'a', tenantId: 't', capacityMinutes: 90 }],
    User: [{ id: 'client', tenantId: 't', archivedAt }],
    Pet: [{ id: 'pet', tenantId: 't', ownerId: 'client', archivedAt }],
    FixedExpense: [{ id: 'schedule', tenantId: 't', amount: '500000', frequency: 'semimonthly' }],
    Expense: [{ id: 'payment', tenantId: 't', fixedExpenseId: 'schedule', fixedExpenseDueOn }],
  };
  const queries = [], tx = { $executeRawUnsafe: async sql => queries.push(sql) };
  for (const model of Prisma.dmmf.datamodel.models) tx[model.name[0].toLowerCase() + model.name.slice(1)] = { findMany: async options => {
    queries.push(options);
    return (fixtures[model.name] ?? []).map(row => Object.fromEntries(Object.entries(row).filter(([field]) => options.select[field])));
  } };
  tx.tenant.findUnique = async () => ({ id: 't' });
  const packet = await buildTenantHandover({ $transaction: async (read, options) => {
    assert.equal(options.isolationLevel, 'RepeatableRead'); return read(tx);
  } }, { tenantId: 't', caseId: 'HN-TEST-READONLY', operator: 'QA', verifiedChannel: 'registered-email' });
  assert.equal(queries[0], 'SET TRANSACTION READ ONLY');
  assert.equal(packet.counts.Tenant, 1); assert.equal(packet.records.StaffCredential, undefined);
  assert.equal(packet.records.ApiKey, undefined); assert.equal(packet.records.WhatsAppConnection, undefined);
  assert.equal(packet.omittedFields.Message, 'whatsappAudioId');
  assert.equal(packet.records.User[0].archivedAt, archivedAt);
  assert.deepEqual(packet.records.Tenant[0].agendaCapacity, fixtures.Tenant[0].agendaCapacity);
  assert.equal(packet.records.Appointment[0].capacityMinutes, 90);
  assert.equal(packet.records.Pet[0].archivedAt, archivedAt);
  assert.equal(packet.records.FixedExpense[0].amount, '500000');
  assert.equal(packet.records.Expense[0].fixedExpenseId, 'schedule');
  assert.equal(packet.records.Expense[0].fixedExpenseDueOn, fixedExpenseDueOn);
});
test('package refuses public destinations, preserves an existing delivery and detects tampering', () => {
  const root = path.resolve(__dirname, '../.cache/tenant-handovers');
  const directory = path.join(root, 'unit-' + randomUUID());
  const packet = { format: 'test', counts: { User: 1 }, records: { User: [{ id: 'synthetic' }] } };
  assert.throws(() => writeHandover(packet, path.resolve(__dirname, '../frontend/public/export')), /PRIVATE_DESTINATION/);
  try {
    const result = writeHandover(packet, directory); assert.equal(result.files, 3);
    assert.equal(verifyHandover(directory).dataSha256, result.dataSha256);
    assert.throws(() => writeHandover(packet, directory), /DESTINATION_EXISTS/);
    fs.appendFileSync(path.join(directory, 'data.json'), 'tamper');
    assert.throws(() => verifyHandover(directory), /INTEGRITY_FAILED/);
  } finally {
    assert.equal(path.dirname(path.resolve(directory)), root);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('CLI refuses ambiguous input without a database connection or secret diagnostics', () => {
  const env = { ...process.env }; delete env.HUELLA_SUPPORT_EXPORT_DATABASE_URL;
  const result = spawnSync(process.execPath, [path.join(__dirname, 'export-tenant-handover.cjs'), '--tenant=not-authorized'], { env, encoding: 'utf8', timeout: 5000, windowsHide: true });
  assert.equal(result.status, 1); assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim(), 'HANDOVER_ARGUMENTS_REQUIRED');
});
