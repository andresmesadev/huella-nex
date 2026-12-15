# Huella Nex 3.4.0

## Cambios

- Peluquerías, centros veterinarios y clínicas ambulatorias pueden configurar cupos simultáneos por área y por profesional. Panel, Portal y WhatsApp comparten la validación. La agenda compartida sigue siendo la configuración inicial. Pet shop de mostrador conserva su recorrido de venta y caja.
- La guía muestra los cupos guardados y explica cómo habilitar Pet shop para controlar insumos de uso interno.
- Reportes, Excel y la vista de impresión muestran ventas de productos, costo vendido, margen bruto y resultado operativo estimado cuando los registros permiten calcularlo.
- La entrega de datos del establecimiento incluye la configuración de cupos y la duración fijada en cada cita.

## Publicación

Publicar desde un commit con CI aprobado. Antes de ejecutar la migración, confirmar una ventana operativa y verificar un respaldo reciente según el procedimiento de restauración. El índice de las citas se construye dentro de la transacción. El límite de cinco segundos corresponde a la espera por bloqueos. El tiempo de construcción depende de la tabla.

Tras desplegar el backend y el frontend, comprobar salud, versión, inicio de sesión, consultas y recorrido de reserva, caja y reportes desde un establecimiento de prueba. Mantener la capacidad desactivada en Mateos Pet durante la publicación. Una activación posterior requiere verificar las citas vigentes, los profesionales y los horarios de cada área.

Si se necesita retroceder antes de activar cupos, verificar que se pueda conservar el esquema aditivo con los escritores anteriores. Si ya hay citas paralelas creadas, resolver primero su compatibilidad con el índice original y preservar las duraciones. Consultar la [decisión sobre agenda](../decisions/036-capacidad-agenda.md), la [decisión sobre Reportes](../decisions/037-guia-y-margen.md) y el [procedimiento de restauración](../operations/DATABASE_BACKUP_AND_RESTORE.md).
