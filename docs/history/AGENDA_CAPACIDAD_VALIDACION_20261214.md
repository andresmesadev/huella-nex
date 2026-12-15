# Capacidad de agenda · Verificación local del 14 de diciembre de 2026

Se implementó el [ADR 036](../decisions/036-capacidad-agenda.md) con los [casos de aceptación](../architecture/agenda-capacidad-profesional-propuesta-20261214.md) en un entorno local con datos ficticios. No hubo despliegue, acceso operativo a Mateos Pet, envíos por WhatsApp ni cambios en cuentas reales.

## Qué se comprobó

| Segmento | Ejercicio y resultado |
| --- | --- |
| Peluquería | Con un cupo, una cita de 90 minutos iniciada a las 09:00 impidió empezar a las 09:20 y 10:20. La recepción cada 20 minutos ofreció las 10:40. Se admitió el inicio de las 17:00 dentro de una ventana hasta las 17:20, sujeto al turno completo. |
| Centro veterinario | Dos veterinarios disponibles pudieron iniciar al mismo tiempo cuando el área tenía dos cupos. Se rechazó la tercera reserva. Una reprogramación fallida conservó la cita anterior. |
| Clínica ambulatoria | La misma regla veterinaria permitió limitar el área a un cupo aun con dos profesionales disponibles. Se verificaron la ocupación contigua y las ausencias. El límite es agregado. No se asignan consultorios individuales ni se gestiona hospitalización. |
| Pet shop de mostrador | Se mantuvo fuera de Agenda. Se reintentó una venta mixta por $50.000. El inventario pasó de 10 a 8 una sola vez y el cierre quedó sin citas ni comisiones. Los negocios mixtos configuran únicamente las áreas con agenda. |

Se verificó en navegador un pago de $75.000, con $40.000 en efectivo y $35.000 por transferencia, una unidad descontada y $24.000 de comisión únicamente por el servicio. El cierre móvil conservó un gasto de $5.000 y rechazó el segundo cierre. El formulario persistió tras recargar, sin desbordamientos a 320, 768 y 1440 px. Usa etiquetas nativas, validación tras interacción y anuncios de estado accesibles.

## Protección de las agendas actuales

La capacidad queda desactivada por defecto, también en altas nuevas. El ensayo de migración ejecutó el SQL real sobre tablas temporales con las columnas relevantes de la versión anterior. Conservó las dos recepciones consecutivas, la cancelación y el rechazo de duplicados. Otro ensayo aplicó todas las migraciones desde una base vacía y verificó el esquema de Prisma.

El administrador encuentra la opción en **Administración → Horarios y disponibilidad → Capacidad de agenda**. Antes de guardar se deben revisar horarios, profesionales, límites simultáneos y duración de citas genéricas. El formulario propone un cupo por profesional y por área, 90 minutos genéricos en peluquería y 60 en veterinaria. Son valores editables. Un límite de dos en el área permite dos profesionales a la vez si ambos están disponibles.

La activación comprueba las citas activas de hoy y futuras. Si faltan asignaciones o hay cruces incompatibles, se rechaza el cambio sin mover citas. Se bloquea el cambio de servicio entre áreas si alguna gestiona cupos. La duración queda fijada al reservar con capacidad activa. En las citas anteriores sin duración fijada se consulta el servicio vigente o la duración genérica aplicable. Conviene revisar esas citas antes de editar el catálogo. La asignación automática usa un orden estable entre profesionales habilitados. Quien tenga perfil de administración debe seleccionarse manualmente.

## Evidencia y reproducción

| Prueba local | Resultado |
| --- | --- |
| Backend con Jest y dos procesos | 244 suites, 2363 pruebas aprobadas |
| Pruebas auxiliares y de interfaz | 334 aprobadas, incluidas las de configuración y salida de datos |
| PostgreSQL desechable | 23 casos específicos de capacidad y 64 de regresión |
| Ciclo de vida de citas | 11 aprobadas |
| Frontend | ESLint sin errores, TypeScript y compilación de 37 páginas |

En dos carreras con 100 solicitudes hubo 1 aceptación y 99 conflictos para un cupo, y 2 aceptaciones y 98 conflictos para dos. Entre Panel y Portal se enviaron 50 solicitudes por HTTP por un único cupo. Se obtuvo un 201 y 49 respuestas 409, con una sola cita persistida. WhatsApp se probó con adaptadores simulados, incluida la pérdida de disponibilidad al confirmar.

Para repetir, utilizar exclusivamente una instancia PostgreSQL desechable migrada, con proveedores deshabilitados y variables de prueba. La [prueba de PostgreSQL](../../scripts/agenda-capacity-postgres.test.cjs) exige `NODE_ENV=test` y `AGENDA_CAPACITY_TEST_DATABASE_URL` local de pruebas. El recorrido de navegador requiere Docker, la imagen local de pgvector, Playwright y el frontend compilado para verificación.

```sh
npm --prefix backend test -- --maxWorkers=2 --silent
node --test scripts/agenda-capacity-postgres.test.cjs
node --test frontend/tests/agenda-capacity-ui.test.mjs scripts/tenant-handover.test.cjs
npm --prefix frontend run lint
npm --prefix frontend run build
node scripts/verify-onboarding-local.cjs --agenda-capacity --capacity-checkout
```

## Antes de publicar

La versión local sigue en 3.3.1. Corresponde evaluar un incremento menor al preparar la publicación. Verificar respaldo y ventana de mantenimiento para el cambio del índice. La migración usa una transacción y limita la espera de bloqueos a cinco segundos, lo que no limita el tiempo de construcción del índice. Desplegar todos los procesos de reserva compatibles antes de activar cualquier área. Verificar primero un negocio de prueba y mantener la configuración de Mateos Pet sin cambios. Para revertir, seguir las restricciones del ADR 036 sobre citas activas y la unicidad anterior.
