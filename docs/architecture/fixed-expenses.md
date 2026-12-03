# Gastos fijos

## Definición funcional

Administración programa gastos recurrentes y sueldos en **Punto de venta → Gastos → Gastos fijos**. Consulta los vencimientos por mes y registra un pago cuando sale el dinero. El importe configurado corresponde a un vencimiento. El importe real, la fecha y el medio se confirman al pagar.

## Casos de uso

- Un gasto mensual tiene un día entre el 1 y el 31. Un gasto quincenal tiene un día entre el 1 y el 15 y otro entre el 16 y el 31. Un día superior al largo del mes se ajusta al último día.
- Para programar un sueldo se selecciona a una persona activa del establecimiento. La descripción del sueldo conserva el nombre al configurar. Las comisiones siguen su flujo de liquidación.
- Suspender conserva los vencimientos hasta el día de suspensión y cualquier pago registrado. Para cambiar una programación se suspende y se crea su reemplazo con la fecha de inicio correspondiente.
- El pago usa la fecha real en la zona de negocio. La anulación se tramita en Gastos o Caja diaria. Al anular se puede registrar un pago corregido para el mismo vencimiento.

## Arquitectura técnica

El contexto Finanzas calcula los vencimientos al consultar un mes. Solo la confirmación invoca `registerExpense` en la misma transacción, con la regla de caja cerrada y el evento `GastoRegistrado`. Caja diaria y Reportes siguen leyendo la fuente financiera existente.

## Persistencia y esquema físico

`FixedExpense` guarda la programación y su vigencia por establecimiento. `Expense` referencia de forma opcional a la programación y guarda el día de vencimiento. La clave foránea incluye el establecimiento. Un índice único parcial permite como máximo un pago activo por vencimiento y conserva las anulaciones. El identificador del pago permite recuperar el resultado de un reintento.

## Decisiones arquitectónicas diferidas

El cálculo de prestaciones, deducciones y liquidaciones de nómina requiere un diseño propio. La programación de gastos registra exclusivamente el importe del pago que confirma administración.
