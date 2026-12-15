// Operates only inside the disposable four-business simulation.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function asStaff(b, member, role, run) {
  const email = role + '-' + randomUUID() + '@example.test';
  await b.api('put', '/staff/' + member.id + '/credential', { email, password: b.password });
  const context = await b.browser.newContext();
  try {
    await b.guardBrowser(context);
    const request = context.request;
    const { csrfToken } = await (await request.get(b.base + '/api/auth/csrf')).json();
    assert.ok(csrfToken);
    const login = await request.post(b.base + '/api/auth/callback/credentials', {
      form: { csrfToken, email, password: b.password, callbackUrl: b.base + '/dashboard', json: 'true' },
    });
    assert.equal(login.status(), 200);
    const { user } = await (await request.get(b.base + '/api/auth/session')).json();
    assert.equal(user?.role, role);
    assert.equal(user.staffId, member.id);
    assert.equal(user.tenantId, b.tenant.id);
    const send = async (method, route, data, status = 200) => {
      const response = await request[method](b.base + '/api/proxy/dashboard' + route, { data });
      assert.equal(response.status(), status, role + ' ' + method + ' ' + route);
      return response.json();
    };
    const access = await send('get', '/access');
    assert.equal(access.capabilities.clinical, role === 'vet');
    assert.equal(access.capabilities.administration, false);
    return await run(send);
  } finally {
    await context.close();
  }
}

async function consumeOnce(b, visit) {
  const product = await b.api('post', '/inventory/products', {
    name: 'Insumo de prueba', internalCode: 'QA-CLINIC', category: 'Insumos', presentation: 'Unidad',
    uses: ['veterinary'], referenceCost: '1000', salePrice: null, stockMinimum: 1, lotPolicy: 'lot_expiry',
    initialStock: { quantity: 10, lotCode: 'SYNTHETIC', expiresOn: '2035-12-01' },
  }, 200, randomUUID());
  const productId = product.product.id;
  const body = { area: 'veterinary', appointmentId: visit.id, reason: 'Uso ficticio en consulta',
    items: [{ productId, quantity: 1 }] };
  const key = randomUUID();
  const first = await b.api('post', '/inventory/consumptions', body, 200, key);
  const again = await b.api('post', '/inventory/consumptions', body, 200, key);
  assert.equal(first.operationId, again.operationId);
  assert.equal((await b.api('get', '/inventory/products/' + productId)).physical, '9');
  assert.equal(await b.prisma.inventoryMovement.count({ where: { tenantId: b.tenant.id, productId, kind: 'consumption' } }), 1);
  b.check('Clínica · insumo vinculado a la atención, un solo movimiento tras reintento y existencias de 10 a 9');
}

module.exports = async function simulateVeterinaryDay(b) {
  const { kind, tenant, prisma, base, date, api, check, customer } = b;
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert(['center', 'clinic'].includes(kind));
  const clinic = kind === 'clinic';
  const label = clinic ? 'Clínica' : 'Centro';
  const limit = clinic ? 1 : 2;
  const vets = [];
  for (const name of ['Veterinaria de prueba A', 'Veterinario de prueba B']) {
    const vet = await api('post', '/staff', { name, role: 'vet' }, 201);
    await api('put', '/staff/' + vet.id + '/contract', { contractType: 'fixed', commissionRate: null });
    vets.push(vet);
  }
  await b.setCapacity('vet', { limit, staffLimits: {}, defaultMinutes: 60, lastStart: null });
  const pets = [];
  for (let i = 0; i < 3; i++) pets.push(await customer(i));
  const visits = [];
  for (let i = 0; i < 2; i++) {
    const vaccine = !clinic && i === 1;
    const price = vaccine ? 50000 : 80000;
    const service = await api('post', '/services', {
      name: vaccine ? 'Vacunación ficticia' : 'Consulta ambulatoria ' + (i + 1), category: 'veterinary',
      duration: vaccine ? 30 : 60, basePrice: price, requiresAppointment: true, appliesCommissionSplit: true,
    }, 201);
    const staffId = vets[i].id;
    const availability = await api('get', '/appointments/available-slots?dateKey=' + date + '&serviceId=' + service.id + '&staffId=' + staffId);
    assert.equal(availability.capacityEnabled, true);
    const pet = pets[i];
    const payload = { userId: pet.ownerId, petId: pet.id, serviceId: service.id, staffId, dateKey: date, hour: 9 };
    if (clinic && i === 1) {
      assert(!availability.slots.includes(9) && !availability.slots.includes(9.5));
      await api('post', '/appointments', payload, 409);
      await api('post', '/appointments', { ...payload, hour: 9.5 }, 409);
      payload.hour = 10;
    }
    assert(availability.slots.includes(payload.hour));
    const appt = i === 0 ? await b.bookMobile(payload) : await api('post', '/appointments', payload, 201);
    visits.push({ appt, service, staffId, pet, vaccine, price });
  }
  await api('post', '/appointments', { userId: pets[2].ownerId, petId: pets[2].id,
    serviceId: visits[0].service.id, dateKey: date, hour: 9 }, 409);
  const stored = await prisma.appointment.findMany({ where: { tenantId: tenant.id } });
  assert.equal(stored.length, 2);
  for (const { appt, staffId, vaccine } of visits) {
    const row = stored.find(a => a.id === appt.id);
    assert.equal(row.staffId, staffId);
    assert.equal(row.capacityMinutes, vaccine ? 30 : 60);
  }
  check(clinic ? 'Clínica · dos veterinarios con un cupo común, rechaza 09:00 y 09:30 ocupadas y permite 10:00'
    : 'Centro · consulta y vacunación simultáneas con dos profesionales, tercera reserva rechazada');

  const followup = new Date(date + 'T15:00:00Z');
  followup.setUTCDate(followup.getUTCDate() + 7);
  const recordRoute = v => '/appointments/' + v.appt.id + '/medical-record';
  if (clinic) {
    const desk = await api('post', '/staff', { name: 'Recepción de prueba', role: 'receptionist' }, 201);
    await asStaff(b, desk, 'receptionist', async send => {
      await send('get', recordRoute(visits[0]), undefined, 403);
      await send('put', recordRoute(visits[0]), { reason: 'No debe registrarse' }, 403);
      await send('get', '/pets/' + pets[0].id + '/records', undefined, 403);
    });
  } else {
    await api('get', '/inventory/products', undefined, 403);
    check('Centro · sin módulo Pet shop, el inventario queda bloqueado');
  }
  for (const visit of visits) {
    const { appt, service, staffId, pet, vaccine, price } = visit;
    const route = '/appointments/' + appt.id;
    if (appt.status !== 'arrived') await api('patch', route, { status: 'arrived' });
    await api('patch', route, { status: 'in_progress' });
    const body = { reason: service.name, findings: 'Observación sintética', diagnosis: 'Simulación',
      weight: 12, staffId, nextControlAt: followup.toISOString() };
    const attend = async send => {
      const record = await send('put', recordRoute(visit), body);
      assert.equal(record.staffId, staffId);
      assert.equal(record.appointmentId, appt.id);
      assert.equal(record.version, 1);
      await send('put', recordRoute(visit), { ...body, expectedVersion: 0, reason: 'Edición obsoleta' }, 409);
      assert.equal((await send('get', recordRoute(visit))).reason, body.reason);
      const pending = await send('get', '/pets/' + pet.id + '/next-actions');
      const control = pending.filter(a => a.type === 'control' && a.sourceRecordId === record.id);
      assert.equal(control.length, 1);
      assert.equal(control[0].dueAt, body.nextControlAt);
      assert.equal(control[0].status, 'pending');
      await send('post', route + '/complete', {});
    };
    if (clinic && visit === visits[0]) {
      await asStaff(b, vets[0], 'vet', async send => {
        await send('put', recordRoute(visits[1]), body, 403);
        await send('post', route + '/complete', {}, 422);
        await send('get', '/transactions', undefined, 403);
        await attend(send);
      });
      check('Clínica · acceso real por rol, recepción sin historia, veterinaria sin caja ni edición de otra atención y cierre condicionado a historia');
      await consumeOnce(b, appt);
    } else await attend(api);
    if (vaccine) {
      await api('post', '/pets/' + pet.id + '/records', {
        type: 'vaccine', title: service.name, detail: 'Lote ficticio', date: appt.date, staffId,
      }, 201);
    }
    const history = await api('get', '/pets/' + pet.id + '/records');
    assert.equal(history.filter(r => r.type === 'consultation' && r.appointmentId === appt.id && r.staffId === staffId).length, 1);
    assert.equal(history.filter(r => r.type === 'vaccine' && r.staffId === staffId).length, vaccine ? 1 : 0);
    const key = randomUUID();
    const payment = { appointmentCheckout: true, appointmentId: appt.id, userId: pet.ownerId, petId: pet.id,
      paymentMethod: visit === visits[0] ? 'cash' : 'transfer', items: [
        { description: service.name, itemKind: 'service', appointmentComponent: 'service', quantity: 1, unitPrice: price },
      ] };
    const receipt = await api('post', '/transactions', payment, 201, key);
    const replay = await api('post', '/transactions', payment, 200, key);
    assert.equal(receipt.id, replay.id);
    assert.equal(receipt.total, price);
    assert.equal(receipt.paymentMethod, payment.paymentMethod);
  }
  assert.equal(await prisma.appointment.count({ where: { tenantId: tenant.id, status: 'completed' } }), 2);
  const income = clinic ? 160000 : 130000;
  check(label + ' · dos atenciones finalizadas con historia y control pendiente, edición obsoleta rechazada y cobros reintentados sin duplicados');
  return { income, commission: 0, details: { veterinarios: 2, cupos: limit, atenciones: 2, controlesPendientes: 2,
    vacunasRegistradas: clinic ? 0 : 1, inventario: clinic ? '10 a 9' : 'sin módulo Pet shop' } };
};
