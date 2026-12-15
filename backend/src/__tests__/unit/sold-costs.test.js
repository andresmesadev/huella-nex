const { soldCosts } = require('../../contexts/inventory/domain/sold-costs');
const { summarizeSoldItems } = require('../../contexts/finance/domain/rules/merchandise-summary.rules');

function lot(lotId, entries) {
  let balance = 0;
  return entries.map(([kind, delta, fields]) => {
    const row = {
      lotId, productId: 'product', quantity: Math.abs(delta), stockDelta: delta,
      balanceBefore: balance, balanceAfter: balance + delta, kind, ...fields,
    };
    balance += delta;
    return row;
  });
}

test('suma el costo histórico de las unidades surtidas por lotes distintos, incluso si luego cambia el costo', () => {
  const movements = [
    ...lot('a', [
      ['entry', 1, { entryUnitCost: '10.10' }],
      ['sale', -1, { transactionItemId: 'sold' }],
      ['entry', 2, { entryUnitCost: '100.00' }],
      ['sale', -1, { transactionItemId: 'later' }],
    ]),
    ...lot('b', [
      ['entry', 4, { entryUnitCost: '20.03' }],
      ['sale', -2, { transactionItemId: 'sold' }],
    ]),
  ];
  expect(soldCosts(movements).get('sold')).toEqual({
    productId: 'product', quantity: 3, costCents: 5016, missingUnits: 0,
  });
  expect(soldCosts(movements).get('later').costCents).toBe(10000);
});

test('la entrada corregida reemplaza el precio anterior y una devolución conserva el costo original', () => {
  const costs = soldCosts(lot('a', [
    ['entry', 1, { id: 'bad', entryUnitCost: '30.00' }],
    ['entry_reversal', -1, { sourceMovementId: 'bad' }],
    ['entry', 1, { entryUnitCost: '10.00' }],
    ['sale', -1, { id: 'first', transactionItemId: 'void' }],
    ['return_restock', 1, { sourceMovementId: 'first' }],
    ['sale', -1, { transactionItemId: 'sold' }],
  ]));
  expect(costs.get('sold')).toMatchObject({ quantity: 1, costCents: 1000, missingUnits: 0 });
  expect(summarizeSoldItems([{
    total: '40.00', items: [{ id: 'sold', productId: 'product', quantity: 1, total: '40.00' }],
  }], costs, false, 40)).toMatchObject({ sales: 40, units: 1, grossMargin: 30 });
});

test.each([
  ['entry', { entryUnitCost: '30.00' }],
  ['adjustment', {}],
])('el movimiento %s impide atribuir un costo a ventas de un lote con unidades mezcladas', (kind, fields) => {
  const costs = soldCosts(lot('a', [
    ['entry', 1, { entryUnitCost: '10.00' }],
    [kind, 1, fields],
    ['sale', -2, { transactionItemId: 'uncertain' }],
    ['entry', 1, { entryUnitCost: '0' }],
    ['sale', -1, { transactionItemId: 'free' }],
  ]));
  expect(costs.get('uncertain').missingUnits).toBe(2);
  expect(costs.get('free')).toMatchObject({ costCents: 0, missingUnits: 0 });
});

test('una línea manual sin respaldo omite costo y estimación aunque otras líneas tengan costo', () => {
  const costs = new Map([['stock', { productId: 'product', quantity: 1, costCents: 1000, missingUnits: 0 }]]);
  expect(summarizeSoldItems([{
    total: '50', items: [
      { id: 'stock', productId: 'product', quantity: 1, total: '20' },
      { id: 'manual', itemKind: 'product', quantity: 2, total: '30' },
    ],
  }], costs, false, 50)).toMatchObject({
    units: 3, missingUnits: 2, sales: 50, cost: null, grossMargin: null, operatingResult: null, reason: 'missing_cost',
  });
});
