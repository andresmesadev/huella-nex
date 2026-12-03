# Gastos fijos

## Definición funcional

Administración programa gastos recurrentes y sueldos en **Punto de venta → Gastos → Gastos fijos**. Consulta los vencimientos por mes y registra un pago cuando sale el dinero. El importe de un gasto corresponde a un vencimiento. El valor de un sueldo nuevo corresponde al mes completo. El importe real, la fecha y el medio se confirman al pagar.

## Casos de uso

- Las categorías para nuevas programaciones son Arriendo, Nómina, Servicios públicos y Otros gastos. Las categorías históricas siguen siendo consultables.
- Un gasto mensual tiene un día entre el 1 y el 31. Un gasto quincenal tiene un día entre el 1 y el 15 y otro entre el 16 y el 31. Un día superior al largo del mes se ajusta al último día.
- Para programar un sueldo se selecciona a una persona activa con contrato fijo del establecimiento. El sueldo mensual tiene una fecha de pago. El quincenal divide el total mensual entre dos fechas y asigna cualquier centavo sobrante a la segunda quincena. La descripción del sueldo conserva el nombre al configurar. Las comisiones siguen su flujo de liquidación.
- Editar permite cambiar el concepto, el valor y la programación. El concepto de un arriendo o sueldo se deriva de su categoría o persona. Cuando existe un pago vinculado, los cambios empiezan como mínimo en el mes posterior al último vencimiento registrado y a partir del mes actual. Los vencimientos del período anterior, incluidos los pendientes, conservan la programación que les dio origen.
- Eliminar borra la programación y retira sus vencimientos pendientes de la consulta. Los pagos registrados siguen visibles en Gastos fijos y Caja diaria. Las programaciones suspendidas con anterioridad conservan su vigencia histórica.
- El pago usa la fecha real en la zona de negocio. La anulación se tramita en Gastos o Caja diaria. Al anular se puede registrar un pago corregido para el mismo vencimiento.

## Arquitectura técnica

El contexto Finanzas calcula los vencimientos al consultar un mes. Solo la confirmación invoca `registerExpense` en la misma transacción, con la regla de caja cerrada y el evento `GastoRegistrado`. Caja diaria y Reportes siguen leyendo la fuente financiera existente.

## Persistencia y esquema físico

`FixedExpense` guarda la programación y su vigencia por establecimiento. `amountIsMonthly` identifica los sueldos configurados como valor mensual. Los registros previos conservan el importe por pago con el que se crearon. `Expense` referencia de forma opcional a la programación y guarda el día de vencimiento. La clave foránea incluye el establecimiento. Un índice único parcial permite como máximo un pago activo por vencimiento y conserva las anulaciones. Al eliminar una programación, la misma transacción conserva el identificador original en `deletedFixedExpenseId` y libera la referencia activa. El identificador del pago permite recuperar el resultado de un reintento, incluso después de eliminar la programación.

La edición de una programación con pagos cierra la versión anterior al final del período protegido y crea una sucesora en la misma transacción. `editNotBefore` conserva ese límite en las ediciones posteriores de la sucesora.

## Decisiones arquitectónicas diferidas

El cálculo de prestaciones, deducciones y liquidaciones de nómina requiere un diseño propio. La programación de gastos registra exclusivamente el importe del pago que confirma administración.
