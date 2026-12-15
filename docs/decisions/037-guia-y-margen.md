# 037 · Guía de configuración y margen de productos

15 de diciembre de 2026. Implementación local tras el ensayo local de cuatro negocios ficticios. Complementa las decisiones 015, 017 y 036.

## 1. Definición funcional

Administración debe poder encontrar desde la guía cómo habilitar insumos internos mediante Pet shop y cómo elegir la capacidad de cada agenda. El resumen de Reportes distingue el saldo de movimientos, las ventas de productos, el costo vendido, su margen y el resultado operativo estimado. El cierre oficial conserva su fórmula.

## 2. Casos de uso

La activación de áreas y cupos sigue requiriendo guardar explícitamente. Sin agenda se omiten sus pasos. Solo administración con permiso para gestionar inventario ve costos. El margen resta a los productos vendidos su costo histórico. El resultado estimado parte del saldo de todas las actividades tras gastos y participación profesional. Resta una vez el costo vendido. La cifra depende de que se hayan registrado los demás gastos, como nómina y consumos, y clasificado las compras correctamente.

## 3. Arquitectura

Se reutilizan las rutas protegidas de configuración. Reportes incorpora una lectura opcional dentro de la misma transacción de lectura repetible. Se filtra por establecimiento autenticado y período de pago de Bogotá. Solo entran cobros activos. La anulación financiera excluye la venta incluso antes de reponer existencias. Las salidas por consumo y las devoluciones no son ventas. Se usan los totales registrados de cada artículo.

## 4. Persistencia y límites de la estimación

El costo procede de las entradas del lote que surtió la venta, incluso si son anteriores al período. Se sigue cada lote en orden hasta la salida y se conserva el costo de origen en reposiciones. Tras agotarse un lote, su siguiente entrada inicia una nueva base. Una entrada revertida antes de uso se sustituye por la corregida. Si coexisten costos distintos sin identificación de las unidades, hay ajustes positivos sin costo, faltan movimientos o el artículo es manual, se informa cuántas unidades quedan pendientes y se omiten costo, margen y resultado. No se usa el precio actual del catálogo para reconstruir el pasado.

Se conserva el margen de productos identificados cuando hay cobros sin clasificar, diferencias de detalle o posible doble imputación por gastos activos de compras para venta o insumos y productos. En estos casos se omite el resultado estimado. No hay conciliación automática entre facturas de proveedores y gastos registrados en otras categorías. La estimación tampoco reemplaza la contabilidad.

## 5. Esquema físico

Se leen Transaction, TransactionItem, InventoryMovement, Expense y las comisiones ya consolidadas en Reportes. Sin nuevas columnas, migraciones ni escrituras sobre registros anteriores. La respuesta agrega merchandise para los perfiles autorizados. La interfaz admite respuestas anteriores sin esa sección.

## Verificación local

- Peluquería activó Pet shop desde la guía móvil y registró consumo interno. El enlace de inventario apareció tras guardar. La confirmación de Áreas actualiza los permisos inmediatamente y cancela cualquier lectura iniciada antes de guardar.
- Peluquería, centro veterinario y clínica guardaron sus cupos desde la guía y verificaron los valores tras recargar. La tienda pura omitió la agenda. Una prueba adicional comprobó que guardar cupos en un área conserva los de las otras áreas y los de otro establecimiento.
- La tienda verificó $50.000 de ventas activas, $30.000 de costo vendido, $20.000 de margen bruto y $15.000 de resultado operativo estimado. El saldo de caja tras gastos fue $45.000. Los importes del margen se comprobaron en pantalla, Excel e impresión.
- El ensayo en Chromium y PostgreSQL temporal completó 36 comprobaciones. Jest aprobó 2.385 pruebas y el frontend aprobó otras 10. ESLint, TypeScript y la compilación de Next.js finalizaron correctamente.
