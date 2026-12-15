# Capacidad de agenda por profesional

**14 de diciembre de 2026. Propuesta inicial.** Se conserva como antecedente y matriz de aceptación. Las decisiones que aquí figuran como pendientes se resolvieron para la implementación local en el [ADR 036](../decisions/036-capacidad-agenda.md). Ver la [validación y los límites de activación](../history/AGENDA_CAPACIDAD_VALIDACION_20261214.md).

## Qué motiva el cambio

La decisión A6 protege las reservas concurrentes por establecimiento y área. Las citas compiten por el mismo intervalo de recepción aunque intervengan profesionales diferentes. En peluquería, la comprobación de cruces por profesional emplea también los 20 minutos de recepción, incluso si el servicio dura 90 minutos. Las consecuencias son distintas.

- Una profesional puede recibir dos citas a las 09:00 y 09:20 aunque el negocio haya acordado capacidad de una mascota simultánea.
- Dos profesionales aptos pueden quedar bloqueados para atender a la misma hora dentro de la misma área. Esto importa en peluquerías, centros y clínicas con atención en paralelo.
- El pet shop de mostrador vende sin cita. Sus flujos de existencias, venta y caja sirven como comprobación de regresión.

La primera situación se reprodujo con PostgreSQL desechable. La segunda se deriva de la consulta de conflictos sin filtro de profesional en [la creación de citas](../../backend/src/services/appointment.service.js#L318). El [modelo de dominio](domain-model-v1.md#4-contexto-agenda) distingue Cita, profesional y Disponibilidad. La auditoría del 23 de noviembre difirió la capacidad de peluquería hasta definir simultaneidad y última recepción. [Decisión diferida](../audits/REVISION_MULTIAGENTE_UI_PRODUCTO_20261121.md#media) · [Ensayo de agenda](../audits/GROOMING_20_90_SCHEDULING_REVIEW_20261118.md) · [Decisión A6](../history/ENTREGABLE_4_1_COMPLETION_REPORT.md)

## Comportamiento candidato

- Tratar la recepción y la ocupación como restricciones distintas. La cadencia de inicio y la última recepción siguen las reglas del establecimiento y del área. La ocupación de quien atiende se calcula con un intervalo que empieza en la cita y termina al cumplirse la duración aplicable de la atención.
- Si un negocio acuerda capacidad de una atención simultánea por profesional, la propuesta exige bloquear los cruces de ese profesional. Dos profesionales disponibles y aptos pueden atender en paralelo si la capacidad de recepción y los demás recursos lo permiten.
- Validar la capacidad al ofrecer un horario y al confirmar o reprogramar. La comprobación definitiva debe ser atómica en PostgreSQL. Si falla una reprogramación, la cita original conserva su cupo. Cada establecimiento conserva su aislamiento.
- Agenda, Portal y WhatsApp deben respetar la misma regla. Antes de confirmar sin profesional explícito, el dominio debe poder reservar contra una capacidad verificable. La asignación automática, una reserva de cupo sin asignación o la solicitud de escoger profesional son alternativas que requieren decisión. Hasta resolverla, la disponibilidad del canal debe reflejar el límite acordado.
- La duración de una cita registrada debe seguir siendo interpretable aunque cambie el catálogo. Definir la fuente de duración para citas sin servicio vinculado, servicios históricos y ocupaciones ya existentes antes de adoptar persistencia nueva.

## Pruebas de aceptación propuestas

Son casos del comportamiento candidato. Ejecución recomendada sobre PostgreSQL desechable con establecimientos, profesionales, mascotas y prestadores ficticios. Verificar tanto la respuesta como la persistencia y los horarios ofrecidos.

| Caso | Preparación y operación | Resultado esperado |
| --- | --- | --- |
| **A01 · Peluquería con capacidad 1** | Cita de 90 min a las 09:00. Solicitar a la misma profesional a las 09:20 y 10:20 mediante Agenda. Probar el primer inicio permitido por la cadencia después de las 10:30. | Los cruces no se ofrecen y un intento directo se rechaza. Se acepta el inicio permitido después de liberar la capacidad, si cumple el horario. |
| **A02 · Dos profesionales** | Dos veterinarios aptos, dos mascotas y disponibilidad de recepción para dos consultas a las 10:00. Después intentar otra consulta con el primero a esa hora. | Se guardan las dos consultas de profesionales distintos. La tercera se rechaza. Repetir para una peluquería con dos profesionales. |
| **A03 · Concurrencia** | Lanzar simultáneamente dos reservas para la misma profesional e intervalo, y después dos para profesionales distintos con recepción disponible. | En el primer grupo se guarda solo una cita. En el segundo se guardan ambas. Verificar cantidad y profesional persistido. |
| **A04 · Límites de intervalo** | En un área con inicio permitido a la hora de fin, intentar empezar justo antes del final y exactamente al final de una cita existente. | Se rechaza la superposición y se acepta el inicio contiguo cuando las demás reglas lo permitan. |
| **A05 · Reprogramación y liberación** | Mover una cita a un tramo ocupado. Repetir el intento después de cancelar la cita competidora. | El primer intento conserva hora y asignación originales. El segundo ocupa el nuevo tramo y libera el anterior. |
| **A06 · Recepción y horarios** | Probar horario habitual, horario del área, festivo y ausencia de personal. En la configuración de ensayo de Peluquería hasta las 17:20, comprobar los inicios de 17:00 y 17:20. | Se respeta la última recepción definida y se ocultan cierres y ausencias. Si un servicio puede terminar después del cierre habitual, el caso sigue la decisión aprobada para el negocio. |
| **A07 · Canales** | Solicitar el mismo tramo mediante dashboard y Portal. Simular el adaptador WhatsApp sin conectarlo a Meta. Repetir con profesional omitido. | Cada confirmación aplica la misma ocupación del dominio. Las reservas sin asignación siguen el flujo aprobado y quedan contabilizadas en la disponibilidad. |
| **A08 · Aislamiento** | Dos establecimientos con la misma hora y servicios equivalentes. Intentar reservar con un profesional de otro establecimiento. | Reservar en uno preserva el cupo del otro. Una asignación cruzada se rechaza y conserva ambas agendas. |
| **A09 · Citas existentes** | Citas previas sin profesional o con cruces históricos. Cambiar después la duración de un servicio. | Se aplica la política de compatibilidad aprobada. El cambio no mueve, acorta ni elimina citas históricas de forma implícita. |
| **A10 · Operación y caja** | Completar una atención y cobrarla, con transporte y comisión cuando corresponda. En un pet shop sin agenda, vender un artículo y cerrar caja. | El precio sigue el resolvedor vigente. Cobro, existencias y comisiones conservan sus reglas e idempotencia. La venta de mostrador funciona sin cita. |

Conservar los casos de regresión de [asignación de peluquería](../../backend/src/__tests__/unit/unique-groomer-assignment.test.js) y [disponibilidad](../../backend/src/__tests__/unit/availability-db.service.test.js). Actualizar sus expectativas de capacidad solo después de aprobar la nueva regla. La carga, las escrituras simultáneas y la migración desde citas anteriores requieren pruebas de integración, además de los casos unitarios.

## Decisiones pendientes

1. Confirmar la simultaneidad real de peluquería por profesional y la capacidad de recepción por área. Acordar el límite de inicio y si una atención puede terminar después del cierre.
2. Acordar cómo reservar en Portal y WhatsApp sin profesional. Determinar si en algún negocio la capacidad depende también de espacios o equipos compartidos.
3. Definir la duración que se preserva para las citas anteriores y la transición del índice A6 sin abrir una ventana de sobreventa. Acordar registros existentes con cruces o sin profesional.

Resolver primero la definición funcional y los casos de uso. Si se acepta el cambio de A6, documentar la reconciliación mediante un ADR y pasar por arquitectura técnica, persistencia y esquema físico antes de implementar. [Regla de ejecución](../PHASE_2_EXECUTION_RULE.md)
