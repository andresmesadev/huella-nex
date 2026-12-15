# 036 · Capacidad por establecimiento, área y profesional

14/12/2026. Diseño para implementación local conforme al alcance aceptado por Andrés. Sin autorización de despliegue ni activación en establecimientos reales. Complementa A6 de 4.1 y ADR 012. [Casos y antecedentes](../architecture/agenda-capacidad-profesional-propuesta-20261214.md).

## 1. Definición funcional

El establecimiento opta por área. Sin configuración se mantiene la agenda compartida existente, incluso en negocios nuevos. Al activar, un profesional tiene una plaza salvo ajuste explícito. El límite simultáneo del área es independiente. Ventas de mostrador, caja, transporte, precios y comisiones mantienen sus reglas. Centros y clínicas ambulatorias comparten el área veterinaria. Peluquería conserva su cadencia de 20 minutos y veterinaria la de 30. La hora máxima de inicio es inclusiva dentro de la ventana abierta del área. El turno del profesional y sus ausencias sí deben permitir la duración completa.

## 2. Casos de uso

Administración configura áreas habilitadas. Agenda, Portal y WhatsApp consultan, reservan y reprograman con igual ocupación. Se conserva la asignación explícita. Sin elección se asigna un profesional apto por orden estable, con cupo y horario, dentro de la transacción. Sin servicio concreto se usa la duración genérica definida por el administrador. Cancelar, finalizar o marcar inasistencia libera cupo. La reprogramación excluye la propia cita y preserva el original si falla. La consecutividad automática de peluquería salta los intervalos imposibles. Sin nuevos eventos.

## 3. Arquitectura técnica

Un motor común calcula la ocupación máxima en intervalos semiabiertos y valida capacidades, áreas, fecha y personal. Lectura por día y verificación definitiva en la transacción de escritura con bloqueo por establecimiento y área, más bloqueo del profesional. El cambio de política toma los mismos bloqueos. Sin cruce de Tenant. La configuración se expone a administración autenticada. Pruebas A01–A10 más consecutividad, capacidad múltiple, límites de área, ausencias y cambio posterior de duración. Sin habilitar servicios externos.

Los cambios de asignación y de servicio toman un bloqueo compartido de la política del establecimiento. Para guardar la configuración se toma en exclusiva y se bloquean ambas áreas en orden fijo. Así se puede revisar el conjunto vigente sin serializar entre sí las reasignaciones ordinarias de la agenda anterior. Si un profesional trabaja en dos áreas y una usa capacidad, hay que respetar la duración completa al comparar ambas, incluso para citas previas, y rechazar los cruces al activar. Cambiar el servicio de una cita entre áreas con alguna de ellas gestionada requiere una nueva reserva.

### Decisiones arquitectónicas diferidas

Quedan fuera los recursos físicos individuales, reparto rotativo, hospitalización y trabajos de varias jornadas. El límite agregado del área representa su capacidad compartida.

## 4. Persistencia

Configuración de negocio opcional por área en Tenant. Cada reserva nueva con el modo activo congela sus minutos y profesional. No se reescriben citas antiguas. Los cruces existentes y las reservas sin asignar requieren revisión previa a la activación. No desactivar un área mientras haya reservas activas bajo el modo nuevo. Los cambios posteriores de catálogo no reducen la duración congelada de reservas nuevas.

## 5. Esquema físico

Tenant.agendaCapacity JSONB opcional con claves grooming y vet. Cada clave contiene limit, staffLimits por identificador, defaultMinutes y lastStart opcional. Appointment.capacityMinutes entero positivo opcional. El índice parcial A6 sigue protegiendo las filas sin duración congelada. Las nuevas quedan protegidas mediante serialización transaccional y comprobación del máximo de ocupación, ya que la unicidad por instante impediría el paralelismo. Migración atómica sin actualización masiva. Antes de revertir al esquema anterior hay que desactivar las áreas, comprobar incompatibilidades con A6 y conservar las duraciones. No volver a desplegar escritores antiguos sobre áreas activadas.

[Validación local, compatibilidad y puesta en servicio](../history/AGENDA_CAPACIDAD_VALIDACION_20261214.md)
