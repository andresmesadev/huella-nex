# ADR 035 — Egresos omitidos en una caja cerrada

## Definición funcional

Administración registra un egreso comprobado que quedó fuera del cierre diario. El movimiento conserva la fecha real del pago y distingue la fecha de registro, el responsable y el motivo. El cierre original, el efectivo contado y la base sugerida para la siguiente jornada se conservan.

## Casos de uso

- Desde Caja diaria se selecciona la fecha del pago y se registra el egreso omitido con concepto, categoría, valor, medio y motivo. La fecha debe tener cierre oficial sin asignación a un período financiero.
- Caja y Reportes contabilizan el egreso una sola vez. El detalle del cierre conserva sus importes originales y presenta por separado el ajuste y los importes resultantes.
- Un error en el ajuste se anula con el mecanismo de anulación de egresos y un motivo. La anulación conserva el registro y se restringe a cierres aún sin período financiero.

## Arquitectura técnica

Se reutilizan el registro y la anulación de Finanzas, el bloqueo de la jornada y sus eventos certificados. Solo la ruta administrativa de ajustes solicita la excepción al cierre. La clave de operación permite reintentar una respuesta incierta sin duplicar el egreso. El cierre de un período calcula sus totales y asigna las jornadas en una transacción serializable.

## Persistencia y esquema físico

`Expense` referencia al cierre original por establecimiento y guarda el motivo y el identificador del responsable del ajuste. El registro y su evidencia se guardan en la misma transacción. La relación permite obtener la suma de ajustes activos y conserva el historial de anulaciones. Los cierres existentes y los egresos ordinarios conservan su estructura y comportamiento.

## Decisiones diferidas

La corrección de un período financiero ya oficial y la corrección de ingresos quedan fuera de esta entrega.
