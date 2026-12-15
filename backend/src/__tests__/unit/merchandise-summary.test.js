const { merchandiseSummary } = require('../../contexts/finance/domain/rules/merchandise-summary.rules');

describe('Margen comercial y resultado operativo estimado', () => {
  const shop = Object.freeze({
    sales: 50000, units: 2, missingUnits: 0, cost: 30000,
    unclassified: false, possibleDuplicate: false, afterProfessionalShare: 45000,
  });

  test('separa el margen del saldo que ya descontó el gasto de caja', () => {
    expect(merchandiseSummary(shop)).toStrictEqual({
      sales: 50000, units: 2, missingUnits: 0, cost: 30000,
      grossMargin: 20000, operatingResult: 15000, reason: 'complete',
    });
  });

  test('una atención mixta conserva en el saldo los servicios y las comisiones ya reservadas', () => {
    // $50.000 en productos + $60.000 en servicio − $5.000 de gasto − $24.000 de comisión.
    expect(merchandiseSummary({ ...shop, afterProfessionalShare: 81000 })).toMatchObject({
      sales: 50000, grossMargin: 20000, operatingResult: 51000, reason: 'complete',
    });
  });

  test.each([
    [10.10, 9.99, 10.20, 0.11, 0.21],
    [12.01, 12.02, -0.01, -0.01, -12.03],
    [30000, 30000, 30000, 0, 0],
    [25000, 30000, 20000, -5000, -10000],
    [100, 0, 70, 100, 70],
  ])('ventas %s, costo conocido %s y saldo %s mantienen centavos y signo',
    (sales, cost, afterProfessionalShare, grossMargin, operatingResult) => {
      expect(merchandiseSummary({ ...shop, sales, cost, afterProfessionalShare }))
        .toStrictEqual({ sales, units: 2, missingUnits: 0, cost, grossMargin, operatingResult, reason: 'complete' });
    });

  test.each([
    { missingUnits: 1, cost: 15000 },
    { missingUnits: 2, cost: 0 },
    { missingUnits: 1, cost: 15000, unclassified: true, possibleDuplicate: true },
  ])('el costo parcial nunca se presenta como completo (%j)', partial => {
    expect(merchandiseSummary({ ...shop, ...partial })).toStrictEqual({
      sales: 50000, units: 2, missingUnits: partial.missingUnits,
      cost: null, grossMargin: null, operatingResult: null, reason: 'missing_cost',
    });
  });

  test.each([
    [{ unclassified: true }, 'unclassified'],
    [{ unclassified: true, possibleDuplicate: true }, 'unclassified'],
    [{ possibleDuplicate: true }, 'possible_duplicate'],
  ])('mantiene el margen de productos conocidos y omite el resultado si hay incertidumbre (%j)',
    (flags, reason) => {
      expect(merchandiseSummary({ ...shop, ...flags })).toStrictEqual({
        sales: 50000, units: 2, missingUnits: 0, cost: 30000, grossMargin: 20000, operatingResult: null, reason,
      });
    });

  test.each([
    [{}, 'no_sales'],
    [{ possibleDuplicate: true }, 'no_sales'],
    [{ unclassified: true }, 'unclassified'],
  ])('un período sin productos identificados evita atribuir el saldo de servicios a la tienda (%j)',
    (flags, reason) => {
      expect(merchandiseSummary({ ...shop, sales: 0, units: 0, cost: 0, ...flags }))
        .toMatchObject({ sales: 0, units: 0, missingUnits: 0, operatingResult: null, reason });
    });
});
