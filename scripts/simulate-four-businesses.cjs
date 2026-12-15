// node scripts/verify-onboarding-local.cjs --four-businesses
// Chrome drives registration, opening, first booking/sale and close. Other writes
// use the dashboard proxy. Prisma only seeds event types and checks facts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { buildTenantHandover, writeHandover, verifyHandover } = require('./tenant-handover.cjs');

const profiles = [
  ['grooming', 'Peluquería Nube', ['grooming'], 'grooming'],
  ['center', 'Centro Colibrí', ['veterinary'], 'veterinary'],
  ['clinic', 'Clínica Roble', ['veterinary', 'retail'], 'veterinary'],
  ['retail', 'Tienda Cometa', ['retail'], 'retail'],
];

async function register(page, base, password, kind, label, modules) {
  await page.goto(base + '/onboarding');
  const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  await fill('Tu nombre', 'Administración de prueba');
  await fill('Correo electrónico', kind + '@example.test');
  await fill('Contraseña', password);
  await fill('Confirma tu contraseña', password);
  await click('Continuar');
  await fill('Nombre del negocio', label);
  for (const value of modules) await page.locator('input[name=activities][value=' + value + ']').check();
  await click('Continuar');
  await page.locator('input[name=plan][value=free]').check();
  await click('Revisar registro');
  await page.getByRole('checkbox', { name: /acepto las Condiciones/ }).check();
  const [registration] = await Promise.all([
    page.waitForResponse(r => r.url() === base + '/api/onboarding/register'), click('Crear mi cuenta'),
  ]);
  assert.equal(registration.status(), 201);
  await page.waitForURL(base + '/onboarding/success');
  await page.getByRole('link', { name: 'Configurar mi negocio', exact: true }).click();
  await page.waitForURL(base + '/dashboard/settings?guide=1');
  const guide = page.locator('#setup-guide');
  await guide.getByRole('list', { name: 'Pasos para empezar a operar' }).waitFor();
  assert(await guide.evaluate(el => el.open));
  const steps = await guide.locator('[data-setup-step]').evaluateAll(els => els.map(el => el.dataset.setupStep));
  for (const key of ['services', 'hours', 'capacity']) assert.equal(steps.includes(key), kind !== 'retail');
  assert.equal(steps.includes('inventory'), modules.includes('retail'));
  assert.equal(steps.includes('inventory-setup'), !modules.includes('retail'));
  if (kind !== 'retail') await guide.locator('[data-setup-step="capacity"]').getByText(/Agenda compartida/).waitFor();
  assert(steps.includes('first-operation') && steps.includes('close'));
  return steps;
}

async function capture(page, output, kind, stage) {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      kind + ' ' + stage + ' horizontal overflow at ' + width);
    if ([390, 1440].includes(width)) await page.screenshot({
      path: path.join(output, [kind, stage, width].join('-') + '.png'), fullPage: true, animations: 'disabled',
    });
  }
}

async function handover(b, businesses, result) {
  const { kind, tenant, prisma } = b;
  // This attestation and every identity in this environment are synthetic.
  const request = { tenantId: tenant.id, operator: 'QA SIMULADO', verifiedChannel: 'registered-email',
    caseId: 'HN-SIM-' + kind.toUpperCase() };
  const packet = await buildTenantHandover(prisma, request);
  const directory = path.resolve(__dirname, '../.cache/tenant-handovers', 'simulation-' + randomUUID());
  const written = writeHandover(packet, directory);
  assert.equal(verifyHandover(directory).dataSha256, written.dataSha256);
  const raw = fs.readFileSync(path.join(directory, 'data.json'), 'utf8');
  assert(!raw.includes(b.password) && !raw.includes('legacy-clinic'));
  for (const other of businesses) if (other !== b) assert(!raw.includes(other.tenant.id));
  const { records } = JSON.parse(raw);
  assert.equal(records.Tenant.length, 1);
  assert.equal(records.Tenant[0].id, tenant.id);
  assert.equal(records.DailyClose.length, 1);
  assert.equal(Number(records.DailyClose[0].incomeTotal), result.income);
  assert.equal(records.Appointment.length, { retail: 0, clinic: 2, center: 2, grooming: 3 }[kind]);
  assert(records.Appointment.every(a => a.staffId && a.capacityMinutes > 0 && a.status === 'completed'));
  assert.deepEqual(records.Tenant[0].agendaCapacity, (await prisma.tenant.findUniqueOrThrow({
    where: { id: tenant.id }, select: { agendaCapacity: true },
  })).agendaCapacity);
  if (kind === 'center' || kind === 'clinic') assert(records.MedicalRecord.length >= 2);
  assert.deepEqual((await buildTenantHandover(prisma, request)).records, records);
  b.check(kind + ' · entrega JSON verificada, con cierre y citas propias, sin contraseña de prueba ni otros establecimientos.');
}

async function closeDay({ page, api, date, kind, base, output, check }, { income, commission }) {
  await api('post', '/expenses', { amount: 5000, category: 'other', description: 'Gasto de prueba',
    responsible: 'Administración de prueba', paymentMethod: 'cash' }, 201);
  const body = { date, expectedOpeningCashAmount: 40000, retainedCashAmount: 20000 };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + '/dashboard/settings?guide=1');
  const guide = page.locator('#setup-guide');
  if (kind === 'grooming') await guide.getByRole('link', { name: 'Preparar inventario' }).waitFor();
  await guide.getByRole('link', { name: 'Revisar jornada', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Cierre del día y comisiones', exact: true });
  await panel.getByRole('button', { name: 'Cerrar día', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Guardar cierre del día', exact: true });
  await dialog.getByLabel('Efectivo que dejas para la siguiente jornada (COP)').fill('20000');
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/daily-close') && r.request().method() === 'POST'),
    dialog.getByRole('button', { name: 'Confirmar cierre del día', exact: true }).click(),
  ]);
  assert.equal(response.status(), 201);
  const snapshot = await response.json();
  assert.equal(snapshot.incomeTotal, income);
  assert.equal(snapshot.expenseTotal, 5000);
  assert.equal(snapshot.openingCashAmount, 40000);
  assert.equal(snapshot.retainedCashAmount, 20000);
  assert.equal(snapshot.netAmount, income - 5000);
  assert.equal(snapshot.staffBreakdown.reduce((sum, row) => sum + Number(row.staffShare), 0), commission);
  await api('post', '/daily-close', body, 409);
  await api('put', '/cash/opening', { date, amount: 0 }, 409);
  const history = await api('get', '/financial-history?from=' + date + '&to=' + date);
  assert.equal(history.days[0].staffCommissionTotal, commission);
  assert.equal(history.days[0].netAfterCommissions, income - 5000 - commission);
  const closed = panel.getByText('Cierre oficial guardado.', { exact: true });
  await closed.waitFor();
  await page.reload();
  await closed.waitFor();
  assert((await panel.innerText()).includes((income - 5000 - commission).toLocaleString('es-CO')));
  await capture(page, output, kind, 'cierre');
  check(kind + ' · cierre, comisiones, histórico y recarga coinciden. Doble cierre y cambio de base rechazados.');
}

async function verifyMerchandise({ page, api, kind, base, output, check }, { income, commission }, inventory) {
  const summary = await api('get', '/reports/summary?period=month&offset=0');
  assert.equal(summary.afterProfessionalShare.value, income - commission - 5000);
  if (kind !== 'retail') {
    assert.equal(summary.merchandise?.reason, inventory ? 'no_sales' : undefined);
    return;
  }
  assert.deepEqual(summary.merchandise, {
    sales: 50000, units: 2, missingUnits: 0, cost: 30000,
    grossMargin: 20000, operatingResult: 15000, reason: 'complete',
  });
  await page.goto(base + '/dashboard/reports');
  const title = 'Margen de productos y resultado operativo';
  const heading = page.getByRole('heading', { name: title, exact: true });
  await heading.waitFor();
  const section = heading.locator('..');
  const labels = ['Ventas de productos', 'Costo de mercancía vendida',
    'Margen bruto de productos', 'Resultado operativo estimado'];
  const values = [50000, 30000, 20000, 15000];
  assert.deepEqual(await section.locator('dt').allTextContents(), labels);
  assert.deepEqual((await section.locator('dd').allTextContents()).map(value => Number(value.replace(/\D/g, ''))), values);
  await capture(page, output, kind, 'margen');
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar Excel', exact: true }).click();
  const file = await downloadReady;
  const Excel = require('../frontend/node_modules/exceljs');
  const workbook = new Excel.Workbook();
  await workbook.xlsx.readFile(await file.path());
  const rows = new Map();
  workbook.getWorksheet('Resumen').eachRow(row => rows.set(row.getCell(1).value, row.getCell(2).value));
  assert.deepEqual(labels.map(label => rows.get(label)), values);
  await page.getByRole('button', { name: 'Vista de impresión', exact: true }).click();
  const print = page.getByRole('dialog', { name: 'Vista de impresión del reporte', exact: true });
  const printSection = print.getByRole('heading', { name: title, exact: true }).locator('..');
  await printSection.waitFor();
  assert.deepEqual((await printSection.locator('dd').allTextContents()).map(value => Number(value.replace(/\D/g, ''))), values);
  await print.getByRole('button', { name: 'Cerrar', exact: true }).first().click();
  check('Pet shop · margen de $20.000, resultado estimado de $15.000 y saldo de $45.000 verificados. El margen coincide en Reportes, Excel e impresión.');
}

module.exports = async function simulate({ prisma, base, browser, password, output, check, reviewFixture }) {
  const db = new URL(process.env.DATABASE_URL);
  assert.equal(db.hostname, '127.0.0.1');
  assert.equal(db.pathname, '/onboarding_test');
  reviewFixture.assertLocalUrl(base);
  assert.equal(await prisma.tenant.count(), 1);
  const control = () => prisma.tenant.findUniqueOrThrow({ where: { id: 'legacy-clinic' } });
  const original = await control();
  const date = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const types = {
    Staff: ['StaffRegistrado', 'StaffActualizado', 'ComisiónRegistrada', 'ComisiónAnulada'],
    Servicios: ['ServicioCreado', 'ServicioActualizado'], Agenda: ['CitaCompletada'],
    Finanzas: ['CobroRegistrado', 'CobroLiquidado', 'CierreDíaGenerado', 'GastoRegistrado', 'VentaAnulada'],
  };
  await prisma.eventType.createMany({ data: Object.entries(types).flatMap(([originContext, names]) =>
    names.map(name => ({ name, originContext }))), skipDuplicates: true });
  const businesses = [], evidence = [], failures = [];
  const file = path.join(output, 'resultados.json');
  const persist = status => fs.writeFileSync(file, JSON.stringify({ date, status, evidence, failures }, null, 2));
  persist('running');
  for (const [kind, label, modules, scenario] of profiles) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await reviewFixture.guardBrowser(context);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      const started = Date.now();
      const steps = await register(page, base, password, kind, label, modules);
      const guideMs = Date.now() - started;
      const session = await (await context.request.get(base + '/api/auth/session')).json();
      assert.equal(session.user.role, 'admin');
      assert.equal(session.user.isSuperAdmin, false);
      const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: session.user.tenantId } });
      assert.equal(tenant.name, label);
      assert.equal(tenant.plan, 'free');
      assert.equal(tenant.agendaCapacity, null);
      assert.deepEqual(tenant.activeModules, modules);
      const tenantId = tenant.id;
      let firstOperationMs;
      page.on('response', r => {
        if (r.status() === 201 && r.request().method() === 'POST'
          && /\/(appointments|transactions)$/.test(new URL(r.url()).pathname)) firstOperationMs ??= Date.now() - started;
      });
      async function api(method, route, data, expected = 200, key) {
        const response = await context.request[method](base + '/api/proxy/dashboard' + route, {
          data, headers: key ? { 'Idempotency-Key': key } : {},
        });
        const text = await response.text();
        assert.equal(response.status(), expected, kind + ' ' + method + ' ' + route + ' returned ' + response.status()
          + (response.ok() ? '' : ' ' + text.slice(0, 280)));
        return text ? JSON.parse(text) : null;
      }
      const access = await api('get', '/access');
      assert.deepEqual(access.activeModules, modules);
      assert.equal(access.capabilities.schedule, kind !== 'retail');
      assert.equal(access.capabilities.clinical, modules.includes('veterinary'));
      assert.equal(access.capabilities.inventory_manage, modules.includes('retail'));
      await capture(page, output, kind, 'guia');
      check(kind + ' · alta móvil, acceso y guía según actividades. Plan Evaluación sin pago.');
      if (!modules.includes('retail')) await api('get', '/inventory/products', undefined, 403);
      if (kind === 'grooming') {
        await page.setViewportSize({ width: 390, height: 844 });
        const guide = page.locator('#setup-guide');
        await guide.getByRole('button', { name: 'Ir a Áreas', exact: true }).click();
        const toggle = page.getByRole('checkbox', { name: 'Pet shop', exact: true });
        await toggle.waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'area-retail');
        assert.equal(await toggle.isChecked(), false);
        await toggle.check();
        await api('get', '/inventory/products', undefined, 403);
        await page.getByRole('button', { name: 'Guardar áreas', exact: true }).click();
        await guide.getByRole('link', { name: 'Preparar inventario', exact: true }).waitFor();
        assert.equal(await guide.locator('[data-setup-step="inventory-setup"]').count(), 0);
        assert.equal((await api('get', '/access')).capabilities.inventory_consume, true);
        check('Peluquería · inventario bloqueado inicialmente y habilitado al añadir Pet shop.');
      }
      if (kind !== 'retail') {
        const businessHours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
          .map(d => [d, { active: true, open: '00:00', close: '23:59' }]));
        await api('put', '/tenant/profile', { businessHours });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#setup-guide').getByRole('link', { name: 'Confirmar base', exact: true }).click();
      const opening = page.getByRole('region', { name: 'Dinero base de caja', exact: true });
      await opening.getByLabel('Base de efectivo (COP)', { exact: true }).fill('40000');
      const [saved] = await Promise.all([
        page.waitForResponse(r => r.url().includes('/cash/opening') && r.request().method() === 'PUT'),
        opening.getByRole('button', { name: 'Confirmar base', exact: true }).click(),
      ]);
      assert.equal(saved.status(), 200);
      const pets = new Map();
      async function customer(index) {
        if (!pets.has(index)) {
          const name = 'Luna ' + index;
          await api('post', '/clients/with-pets', { name: 'Familia de prueba ' + index,
            phone: '555' + String(index).padStart(7, '0'), pets: [{ name, type: 'dog' }] }, 201);
          pets.set(index, await prisma.pet.findFirstOrThrow({ where: { tenantId, name } }));
        }
        return pets.get(index);
      }
      const b = { kind, tenant, prisma, context, page, base, date, api, check, output, customer,
        password, browser, guardBrowser: reviewFixture.guardBrowser };
      b.setCapacity = async (bucket, policy) => {
        await page.goto(base + '/dashboard/settings?guide=1');
        const guide = page.locator('#setup-guide');
        await guide.getByRole('button', { name: 'Configurar cupos', exact: true }).click();
        const form = page.getByRole('form', { name: 'Capacidad de agenda' });
        const toggle = form.getByRole('checkbox', { name: /Aplicar límites de/ });
        assert.equal(await toggle.isChecked(), false);
        await toggle.check();
        await form.getByLabel('Máximo de citas simultáneas del área').fill(String(policy.limit));
        assert.equal(await form.getByLabel('Minutos si no se indica servicio').inputValue(), String(policy.defaultMinutes));
        if (policy.lastStart) await form.getByLabel('Última recepción (opcional)').fill(policy.lastStart);
        await form.getByRole('button', { name: 'Guardar capacidad' }).click();
        await form.getByText('Capacidad de agenda guardada.').waitFor();
        assert.deepEqual((await api('get', '/agenda-capacity')).areas, { [bucket]: policy });
        const status = guide.locator('[data-setup-step="capacity"] [role="status"]');
        const summary = policy.limit === 1 ? '1 cupo simultáneo' : policy.limit + ' cupos simultáneos';
        await status.getByText(summary, { exact: false }).waitFor();
        // Only extend the viewport after saving so the sticky toolbar stays
        // above the full-form capture. Actual interaction is at 390 x 844.
        const viewport = page.viewportSize();
        const height = Math.ceil((await form.boundingBox()).height) + 440;
        await page.setViewportSize({ width: viewport.width, height });
        await form.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await form.screenshot({ path: path.join(output, kind + '-capacidad.png'), animations: 'disabled' });
        await page.setViewportSize(viewport);
        await page.reload();
        await status.getByText(summary, { exact: false }).waitFor();
        check(kind + ' · capacidad desactivada inicialmente. Límites guardados desde la guía móvil y comprobados por API.');
      };
      b.beginOperation = async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(base + '/dashboard/settings?guide=1');
        const name = kind === 'retail' ? 'Ir a Cobrar' : 'Ir a Agenda';
        await page.locator('#setup-guide').getByRole('link', { name, exact: true }).click();
      };
      b.bookMobile = async ({ petId, serviceId, staffId, dateKey, hour }) => {
        const pet = await prisma.pet.findFirstOrThrow({ where: { id: petId, tenantId } });
        await b.beginOperation();
        const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Nueva cita', exact: true }) });
        await dialog.getByLabel('Propietario o mascota', { exact: true }).fill(pet.name);
        await dialog.getByRole('button', { name: 'Seleccionar ' + pet.name + ' de ' }).click();
        await dialog.locator('#appointment-service').selectOption(serviceId);
        await dialog.locator('#appointment-professional').selectOption(staffId);
        await dialog.locator('#appointment-date').fill(dateKey);
        await dialog.locator('#appointment-hour').selectOption(String(hour));
        await page.screenshot({ path: path.join(output, kind + '-cita.png'), animations: 'disabled' });
        const [response] = await Promise.all([
          page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/appointments') && r.request().method() === 'POST'),
          dialog.getByRole('button', { name: 'Crear cita', exact: true }).click(),
        ]);
        assert.equal(response.status(), 201);
        const booking = await response.json();
        await dialog.waitFor({ state: 'hidden' });
        check(kind + ' · primera cita desde la guía móvil, con mascota, profesional y hora.');
        return booking;
      };
      const result = await require('./simulate-' + scenario + '-day.cjs')(b);
      assert(firstOperationMs > 0);
      await closeDay(b, result);
      await verifyMerchandise(b, result, access.capabilities.inventory_manage || kind === 'grooming');
      assert.deepEqual(errors, []);
      businesses.push(b);
      evidence.push({ kind, label, modulesAtRegistration: modules, steps, guideMs, firstOperationMs,
        ...result, expense: 5000, afterCommission: result.income - result.commission - 5000 });
    } catch (error) {
      failures.push(kind);
      console.error(kind, error.stack.replaceAll(password, '[redacted]').slice(0, 1300));
      await page.screenshot({ path: path.join(output, kind + '-failed.png'), fullPage: true }).catch(() => {});
    }
    persist('running');
  }
  if (failures.length) persist('failed');
  assert.deepEqual(failures, []);
  persist('checking-isolation-and-handover');
  assert.equal(new Set(businesses.map(b => b.tenant.id)).size, 4);
  for (const b of businesses) {
    await handover(b, businesses, evidence.find(e => e.kind === b.kind));
    const own = await b.api('get', '/staff');
    assert(JSON.stringify(own).includes(b.tenant.id) || JSON.stringify(own).includes('Administración de prueba'));
    for (const other of businesses.filter(x => x !== b)) {
      assert.deepEqual(await b.api('get', '/staff?tenant=' + other.tenant.id), own);
      const client = await prisma.user.findFirst({ where: { tenantId: other.tenant.id } });
      if (client) await b.api('get', '/clients/' + client.id, undefined, 404);
    }
  }
  assert.deepEqual(await control(), original);
  assert.equal(await prisma.tenant.count(), 5);
  assert.deepEqual(reviewFixture.stripeCalls, []);
  assert.deepEqual(reviewFixture.blockedBrowserRequests, []);
  check('Cuatro sesiones aisladas, doce cruces de personal rechazados o ignorados, control intacto y cero llamadas de facturación.');
  persist('passed');
  return businesses.map(({ tenant, kind }) => ({ tenantId: tenant.id, module: kind }));
};
