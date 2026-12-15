// Called by the disposable four-business simulation. All writes use the
// authenticated dashboard. Prisma independently verifies the persisted results.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async function simulateGroomingDay({ tenant, prisma, date, api, check, customer, base, bookMobile, setCapacity }) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  const db = new URL(process.env.DATABASE_URL);
  assert.equal(db.hostname, '127.0.0.1');
  assert.equal(db.pathname, '/onboarding_test');
  const tenantId = tenant.id;
  const groomers = [];
  for (const name of ['Alba Prueba', 'Beto Prueba', 'Clara Prueba']) {
    const person = await api('post', '/staff', { name, role: 'groomer' }, 201);
    await api('put', '/staff/' + person.id + '/contract', { contractType: 'service', commissionRate: 0.4 });
    groomers.push(person.id);
  }
  const service = await api('post', '/services', {
    name: 'Baño y corte de prueba', category: 'grooming', duration: 90,
    basePrice: 60000, requiresAppointment: true, appliesCommissionSplit: true,
  }, 201);
  const grooming = { limit: 3, defaultMinutes: 90, staffLimits: {}, lastStart: '17:00' };
  await setCapacity('grooming', grooming);
  const pets = [];
  for (let n = 1; n <= 4; n++) pets.push(await customer(n));
  const book = (i, hour, staffId, expected, transport) => api('post', '/appointments', {
    dateKey: date, hour, serviceId: service.id, userId: pets[i].ownerId, petId: pets[i].id, staffId, transport,
  }, expected);
  const transport = { mode: 'round_trip', address: 'Calle ficticia 1', confirmed: true, amount: 10000 };
  const mobile = await bookMobile({ dateKey: date, petId: pets[1].id, serviceId: service.id, staffId: groomers[1], hour: 9 });
  const visits = [await book(0, 9, groomers[0], 201, transport), mobile,
    await book(2, 9, undefined, 201)];
  await book(3, 9, undefined, 409);
  await book(3, 9 + 20 / 60, groomers[0], 409);
  await book(3, 10 + 20 / 60, groomers[0], 409);
  await api('patch', '/appointments/' + visits[1].id, { staffId: groomers[0] }, 409);
  const { slots } = await api('get', '/appointments/available-slots?dateKey=' + date +
    '&serviceId=' + service.id + '&staffId=' + groomers[0]);
  assert.equal(slots.map(h => Math.round(h * 60)).find(m => m >= 540), 640);
  const rows = await prisma.appointment.findMany({ where: { tenantId } });
  assert.equal(rows.length, 3);
  for (const [i, visit] of visits.entries()) {
    const row = rows.find(a => a.id === visit.id);
    assert.equal(row.staffId, groomers[i]);
    assert.equal(row.capacityMinutes, 90);
    assert.equal(+row.date, Date.parse(date + 'T09:00:00-05:00'));
    if (!i) {
      assert.equal(row.transportMode, 'round_trip');
      assert.equal(Number(row.transportPrice), 10000);
    }
  }
  check('Peluquería · 3 profesionales a las 09:00, último automático. Cuarta cita, cruces y reasignación rechazados. Próximo inicio a las 10:40.');

  // Retail has been enabled by the caller after checking grooming-only access.
  const { product } = await api('post', '/inventory/products', {
    name: 'Dosis de champú de prueba', internalCode: 'SAME-CODE', category: 'Higiene', presentation: 'Unidad',
    uses: ['grooming'], referenceCost: '1000', salePrice: null, stockMinimum: 1, lotPolicy: 'lot_expiry',
    initialStock: { quantity: 10, lotCode: 'PRUEBA', expiresOn: (Number(date.slice(0, 4)) + 2) + '-12-01' },
  }, 200, randomUUID());
  for (const [i, visit] of visits.entries()) {
    const route = '/appointments/' + visit.id;
    if (visit.status !== 'arrived') await api('patch', route, { status: 'arrived' });
    await api('patch', route, { status: 'in_progress' });
    await api('post', route + '/complete', {});
    const where = { tenantId, appointmentId: visit.id };
    const pending = await prisma.transaction.findFirstOrThrow({ where });
    assert.equal(pending.paidAt, null);
    assert.equal(Number(pending.total), i ? 60000 : 70000);
    const consume = {
      area: 'grooming', appointmentId: visit.id, reason: 'Baño ficticio',
      items: [{ productId: product.id, quantity: 1 }],
    };
    const stockKey = randomUUID();
    const movement = await api('post', '/inventory/consumptions', consume, 200, stockKey);
    const repeated = await api('post', '/inventory/consumptions', consume, 200, stockKey);
    assert.equal(repeated.operationId, movement.operationId);
    const items = [{ description: service.name, itemKind: 'service', appointmentComponent: 'service', quantity: 1, unitPrice: 60000 }];
    if (!i) items.push({ description: 'Domicilio de peluquería', itemKind: 'service', appointmentComponent: 'transport', quantity: 1, unitPrice: 10000 });
    const payment = i ? { paymentMethod: i === 1 ? 'cash' : 'transfer' }
      : { paymentMethod: 'mixed', cashAmount: 40000, transferAmount: 30000 };
    const sale = { appointmentCheckout: true, appointmentId: visit.id, userId: pets[i].ownerId, petId: pets[i].id, items, ...payment };
    const key = randomUUID();
    const result = await api('post', '/transactions', sale, 201, key);
    assert.equal(result.id, pending.id);
    assert.equal((await api('post', '/transactions', sale, 200, key)).id, result.id);
    const charges = await prisma.transaction.findMany({ where });
    assert.equal(charges.length, 1);
    assert(charges[0].paidAt);
    assert.equal(charges[0].paymentMethod, payment.paymentMethod);
    if (!i) {
      assert.equal(Number(charges[0].cashAmount), payment.cashAmount);
      assert.equal(Number(charges[0].transferAmount), payment.transferAmount);
    }
    assert.equal(Number(charges[0].total), i ? 60000 : 70000);
    const commissions = await prisma.commission.findMany({ where: { ...where, status: 'active' } });
    assert.equal(commissions.length, 1);
    assert.equal(commissions[0].staffId, groomers[i]);
    assert.equal(Number(commissions[0].resolvedPrice), 60000);
    assert.equal(Number(commissions[0].staffShare), 24000);
  }
  assert.equal((await api('get', '/inventory/products/' + product.id)).physical, '7');
  assert.equal(await prisma.inventoryMovement.count({ where: { tenantId, productId: product.id, kind: 'consumption' } }), 3);
  check('Peluquería · 3 cobros por $190.000, comisiones de $72.000 sin incluir $10.000 de domicilio. Reintentos sin duplicar cobros ni consumos, existencias de 10 a 7.');
  return { income: 190000, commission: 72000, details: {
    appointments: 3, professionals: 3, serviceMinutes: 90, nextStart: '10:40', transport: 10000,
    cash: 100000, transfer: 90000, stock: 7,
  } };
};
