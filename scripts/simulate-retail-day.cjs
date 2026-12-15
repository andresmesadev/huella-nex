// Invoked only from the local onboarding rehearsal. The caller owns cash opening and close.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

module.exports = async function retailDay({ tenant, prisma, page, base, date, api, check, output, beginOperation }) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  assert.equal(new URL(process.env.DATABASE_URL).pathname, '/onboarding_test');
  const where = { tenantId: tenant.id };
  const access = await api('get', '/access');
  assert.deepEqual(access.activeModules, ['retail']);
  assert(access.capabilities.inventory_manage && access.capabilities.cash && !access.capabilities.schedule);
  await api('get', '/agenda-capacity', undefined, 403);

  const { product } = await api('post', '/inventory/products', {
    name: 'Croquetas de demostración', internalCode: 'TIENDA-01', category: 'Alimentos',
    presentation: 'Bolsa', uses: ['retail'], referenceCost: '15000', salePrice: '25000',
    stockMinimum: 2, lotPolicy: 'lot_expiry',
  }, 200, randomUUID());
  const productPath = '/inventory/products/' + product.id;
  const entryPath = productPath + '/entries';
  async function verifyStock(expected) {
    const detail = await api('get', productPath);
    assert.equal(Number(detail.physical), expected);
    assert.equal(Number(detail.available), expected);
  }
  const stockScope = { ...where, productId: product.id };
  const year = Number(date.slice(0, 4));
  const first = { quantity: 7, lotCode: 'LARGO', unitCost: '15000', expiresOn: (year + 2) + '-12-01' };
  const second = { ...first, quantity: 3, lotCode: 'CORTO', expiresOn: (year + 1) + '-01-30' };
  const expired = await api('post', entryPath, { ...first, expiresOn: date }, 409, randomUUID());
  assert.equal(expired.code, 'LOT_EXPIRED');
  await verifyStock(0);
  await api('post', entryPath, first, 200, randomUUID());
  const arrivalKey = randomUUID();
  const arrival = await api('post', entryPath, second, 200, arrivalKey);
  const replay = await api('post', entryPath, second, 200, arrivalKey);
  assert.equal(replay.operationId, arrival.operationId);
  assert.equal(replay.replayed, true);
  const changed = await api('post', entryPath, { ...second, quantity: 4 }, 409, arrivalKey);
  assert.equal(changed.code, 'OPERATION_CONTENT_CHANGED');
  await verifyStock(10);
  const entries = await prisma.inventoryMovement.findMany({ where: { ...stockScope, kind: 'entry' } });
  assert.equal(entries.length, 2);
  const receivedCost = entries.reduce((n, row) => n + row.quantity * Number(row.entryUnitCost), 0);
  assert.equal(receivedCost, 150000);
  check('Pet shop · dos entradas por $150.000 de costo, rechazo del vencido y reintento sin duplicar las 10 unidades');

  const line = quantity => ({ productId: product.id, itemKind: 'product', description: product.name,
    quantity, unitPrice: 25000, priceVersion: product.priceVersion });
  const cash = quantity => ({ paymentMethod: 'cash', items: [line(quantity)] });
  const oversale = await api('post', '/transactions', cash(11), 409, randomUUID());
  assert.equal(oversale.code, 'INSUFFICIENT_STOCK');
  assert.equal(await prisma.transaction.count({ where }), 0);
  await verifyStock(10);
  await beginOperation();
  await page.getByRole('combobox', { name: 'Buscar artículo', exact: true }).fill(product.name);
  await page.getByRole('option').filter({ hasText: product.name }).click();
  await page.getByLabel('Cantidad del artículo 1', { exact: true }).fill('2');
  await page.getByRole('group', { name: 'Método de pago' }).getByRole('button', { name: 'Efectivo + transferencia' }).click();
  await page.locator('#pos-mixed-cash').fill('20000');
  await page.locator('#pos-mixed-transfer').fill('30000');
  await page.getByRole('button', { name: 'Recibí el valor exacto' }).click();
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/transactions') && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Confirmar cobro', exact: true }).click(),
  ]);
  assert.equal(response.status(), 201);
  await page.getByRole('heading', { name: 'Cobro registrado', exact: true }).waitFor();
  const body = response.request().postDataJSON();
  const key = response.request().headers()['idempotency-key'];
  assert(key);
  const sale = await response.json();
  assert.equal(sale.total, 50000);
  assert.equal(sale.cashAmount, 20000);
  assert.equal(sale.transferAmount, 30000);
  const retry = await api('post', '/transactions', body, 200, key);
  assert.equal(retry.id, sale.id);
  assert.equal(retry.replayed, true);
  assert.equal((await api('get', '/pos/operations/' + key)).id, sale.id);
  assert.equal(await prisma.transaction.count({ where }), 1);
  const sold = await prisma.inventoryMovement.findMany({ where: { ...stockScope, kind: 'sale' } });
  assert.equal(sold.length, 1);
  assert.equal(sold[0].lotCodeSnapshot, 'CORTO');
  assert.equal(sold[0].stockDelta, -2);
  await verifyStock(8);
  check('Pet shop · sobreventa rechazada, un cobro de $20.000 en efectivo y $30.000 por transferencia tras reintento, primero el lote de vencimiento más cercano');

  // This second receipt straddles the two lots. A financial void alone must not restock it.
  const other = await api('post', '/transactions', cash(2), 201, randomUUID());
  const tx = '/transactions/' + other.id;
  const returns = tx + '/inventory-returns';
  const returnBody = { reason: 'Devolución de bolsas selladas de prueba',
    items: [{ transactionItemId: other.items[0].id, disposition: 'restock' }] };
  assert.equal((await api('post', returns, returnBody, 409, randomUUID())).code, 'SALE_NOT_VOIDED');
  const voided = await api('post', tx + '/void', { reason: 'Devolución de la segunda compra de prueba' });
  assert.equal(voided.status, 'voided');
  assert.equal(voided.total, 50000);
  await verifyStock(6);
  const returnKey = randomUUID();
  const restored = await api('post', returns, returnBody, 200, returnKey);
  assert.equal((await api('post', returns, returnBody, 200, returnKey)).operationId, restored.operationId);
  assert.equal((await api('post', returns, returnBody, 409, randomUUID())).code, 'ITEM_ALREADY_RETURNED');
  const movements = await prisma.inventoryMovement.findMany({ where: { ...stockScope, transactionId: other.id } });
  const counts = movements.map(m => [m.kind, m.lotCodeSnapshot, m.stockDelta]).sort();
  assert.deepEqual(counts, [['return_restock', 'CORTO', 1], ['return_restock', 'LARGO', 1],
    ['sale', 'CORTO', -1], ['sale', 'LARGO', -1]]);
  await verifyStock(8);
  check('Pet shop · la anulación de la segunda venta mantuvo el stock en 6 y la devolución física repuso una unidad por lote exactamente una vez');

  const report = await api('get', '/reports/summary?period=month&offset=0');
  assert.equal(report.transactionCount, 1);
  assert.equal(report.revenue.value, 50000);
  assert.equal(report.expenses.value, 0);
  assert.equal(report.difference.value, 50000);
  assert.equal(await prisma.appointment.count({ where }), 0);
  assert.equal(await prisma.commission.count({ where }), 0);
  const controlGrossMargin = report.revenue.value - 2 * (receivedCost / 10);
  assert.equal(controlGrossMargin, 20000);
  assert.equal(report.merchandise.grossMargin, controlGrossMargin);
  check('Pet shop · reporte antes del gasto común con $50.000 de diferencia, cero citas y comisiones, y margen bruto de $20.000');
  const viewport = page.viewportSize();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/dashboard/inventory');
    const card = page.locator('[data-inventory-cards] > li').filter({ hasText: product.name });
    await card.waitFor({ state: 'visible' });
    assert.equal(await card.locator('dd').first().innerText(), '8');
    await page.screenshot({ path: path.join(output, 'retail-stock-mobile.png'), fullPage: true, animations: 'disabled' });
    check('Pet shop · el inventario móvil muestra las 8 unidades disponibles después de recargar');
  } finally {
    if (viewport) await page.setViewportSize(viewport);
  }
  return { income: 50000, commission: 0, details: {
    receivedUnits: 10, receivedCost, availableUnits: 8, returnedUnits: 2, voidedReceipts: 1,
    cash: 20000, transfer: 30000, differenceBeforeSharedExpense: report.difference.value,
    controlGrossMargin, scope: 'Se registraron entradas con costo. La devolución física por línea siguió a la anulación completa. El margen bruto del reporte coincide con el cálculo de control. La prueba simula cobros, sin pagos a proveedores ni reembolsos bancarios.',
  } };
};
