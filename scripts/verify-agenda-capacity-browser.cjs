// Only invoked by the local onboarding harness after migrating a disposable DB.
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function verifyRetail({ context, base, password, prisma, check }) {
  const { registerTenantAdministrator } = require('../backend/src/services/onboarding-registration.service');
  const email = 'shop@example.test';
  const { id } = await registerTenantAdministrator({
    name: 'Tienda de prueba', slug: 'tienda-prueba', ownerName: 'Administración tienda',
    activeModules: ['retail'], password, email, acceptTerms: true,
  });
  const shop = await context.browser().newContext();
  try {
    await shop.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await shop.newPage();
    await page.goto(base + '/login');
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill(password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.waitForURL(base + '/dashboard');
    const api = async (method, route, data, expected = 200, key) => {
      const response = await shop.request[method](base + '/api/proxy/dashboard' + route, {
        data, headers: key ? { 'Idempotency-Key': key } : {},
      });
      assert.equal(response.status(), expected, route + ' ' + await response.text());
      return response.json();
    };
    await api('get', '/agenda-capacity', undefined, 403);
    const date = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    await api('put', '/cash/opening', { date, amount: 40000 });
    const { product } = await api('post', '/inventory/products', {
      name: 'Alimento de prueba', internalCode: 'SHOP-A', category: 'Comida', presentation: 'Unidad',
      uses: ['retail'], referenceCost: '1000', salePrice: '25000', stockMinimum: 1, lotPolicy: 'lot_expiry',
      initialStock: { quantity: 10, lotCode: 'FICTICIO', expiresOn: '2030-12-01' },
    }, 200, randomUUID());
    const key = randomUUID();
    const sale = { paymentMethod: 'mixed', cashAmount: 20000, transferAmount: 30000,
      items: [{ productId: product.id, description: product.name, itemKind: 'product', quantity: 2,
        unitPrice: 25000, priceVersion: product.priceVersion }] };
    const saved = await api('post', '/transactions', sale, 201, key);
    assert.equal((await api('post', '/transactions', sale, 200, key)).id, saved.id);
    assert.equal((await api('get', '/inventory/products/' + product.id)).physical, '8');
    const closed = await api('post', '/daily-close', { date, expectedOpeningCashAmount: 40000, retainedCashAmount: 20000 }, 201);
    assert.equal(closed.incomeTotal, 50000);
    assert.equal(await prisma.appointment.count({ where: { tenantId: id } }), 0);
    assert.equal(await prisma.commission.count({ where: { tenantId: id } }), 0);
    check('pet shop sin agenda, venta mixta reintentada una vez, stock 10 a 8, cierre de 50000 y cero citas o comisiones');
  } finally {
    await shop.close();
  }
}

module.exports = async function capacityBrowser({ base, context, page, prisma, password, output, check }) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  assert.equal(new URL(process.env.DATABASE_URL).pathname, '/onboarding_test');
  await context.route('**/*', route => new URL(route.request().url()).origin === base
    ? route.continue() : route.abort());
  const { registerTenantAdministrator } = require('../backend/src/services/onboarding-registration.service');
  const email = 'agenda@example.test';
  const { id } = await registerTenantAdministrator({
    name: 'Agenda de prueba', slug: 'agenda-prueba', ownerName: 'Administración de prueba',
    activeModules: ['veterinary', 'grooming', 'retail'], password, email, acceptTerms: true,
  });
  const person = await prisma.staff.create({ data: { tenantId: id, role: 'groomer', name: 'Sol Prueba' } });
  const read = async tenantId => (await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).agendaCapacity;
  page.setDefaultTimeout(12000);
  await page.goto(base + '/login');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.waitForURL(base + '/dashboard');
  await page.goto(base + '/dashboard/settings?tab=agenda');
  const form = page.getByRole('form', { name: 'Capacidad de agenda' });
  const toggle = form.getByRole('checkbox', { name: 'Aplicar límites de peluquería' });
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await read(id), null);
  await toggle.check();
  const limit = form.getByLabel('Máximo de citas simultáneas del área');
  await limit.fill('0');
  const save = form.getByRole('button', { name: 'Guardar capacidad' });
  await save.click();
  assert.equal(await limit.evaluate(el => el.validity.rangeUnderflow), true);
  assert.equal(await read(id), null);
  await limit.fill('3');
  await form.getByLabel('Sol Prueba').fill('2');
  await form.getByLabel('Última recepción (opcional)').fill('17:00');
  const saved = page.waitForResponse(res => res.url().includes('/dashboard/agenda-capacity') && res.request().method() === 'PUT');
  await save.click();
  assert.equal((await saved).status(), 200);
  await form.getByText('Capacidad de agenda guardada.').waitFor();
  assert.deepEqual(await read(id), { grooming: { limit: 3, defaultMinutes: 90, staffLimits: { [person.id]: 2 }, lastStart: '17:00' } });
  assert.equal(await read('legacy-clinic'), null);
  check('administración real y proxy guardan solo el área elegida y el otro negocio permanece intacto');
  await page.reload();
  await limit.waitFor();
  assert.equal(await limit.inputValue(), '3');
  assert.equal(await form.getByLabel('Sol Prueba').inputValue(), '2');
  assert.equal(await form.getByRole('checkbox', { name: 'Aplicar límites de veterinaria' }).isChecked(), false);
  for (const width of [1440, 768, 320]) {
    await page.setViewportSize({ width, height: 920 });
    assert(await form.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth + 1), 'overflow ' + width);
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click({ trial: true });
    await page.setViewportSize({ width, height: 2000 });
    await form.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await form.screenshot({ path: path.join(output, 'capacidad-' + width + '.png'), animations: 'disabled' });
  }
  check('persistencia tras recarga y formulario sin desbordamiento a 320, 768 y 1440 px');
  await page.setViewportSize({ width: 1440, height: 1000 });
  if (process.argv.includes('--capacity-checkout')) {
    // Only the professional created by the assisted checkout fixture may take this service.
    await prisma.staff.update({ where: { id: person.id }, data: { serviceScope: 'selected' } });
    await require('./verify-assisted-beta-browser.cjs')({ prisma, base, page, context, tenantId: id, output, check });
    const visit = await prisma.appointment.findFirstOrThrow({ where: { tenantId: id, status: 'completed' } });
    assert.equal(visit.capacityMinutes, 20);
    check('el cobro de la cita con capacidad conserva los minutos y el profesional asignado');
    await verifyRetail({ context, base, password, prisma, check });
  }
};
