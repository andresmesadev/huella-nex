# Modelo de Dominio — Plataforma Operativa Inteligente
**Versión:** 1.0  
**Fecha:** 2026-06-26  
**Estado:** Documento vivo — fuente oficial de verdad sobre las entidades del negocio

**Ampliación solicitada el 17/11/2026 — componentes del comprobante:** administración puede corregir también la identidad del servicio/profesional principal y la descripción del domicilio de un cobro pagado, conservando importes, pago y snapshot original de la cita. La comisión principal conserva su origen de cita y se corrige mediante anulación/reemplazo; el domicilio queda excluido de su base. [Diseño y límites de la ampliación](receipt-components-correction-20261117.md).

**Corrección de conceptos cobrados, solicitud del 14/11/2026:** administración puede corregir la identidad del servicio adicional/profesional de una línea pagada sin cambiar el dinero recibido. La revisión conserva motivo, antes/después y actor como Evento de Dominio; la comisión se corrige mediante anulación y registro de la correspondiente, sin tocar otras líneas ni comisiones consolidadas. [Diseño, alcance y cinco etapas](receipt-concept-correction-20261114.md).

**Precisión del 14/11/2026 — domicilio habitual:** las nuevas citas manuales de peluquería parten de la modalidad habitual explícita de la mascota cuando no reciben una elección propia. Se conserva una instantánea por visita, la dirección sigue siendo obligatoria y confirmar tarifa requiere el permiso vigente; los importes pendientes no se convierten en cero. Veterinaria, WhatsApp y los registros anteriores conservan sus contratos. [Diseño y validación](manual-appointment-transport-preference-20261114.md).

---

## Propósito de este documento

Este documento define el mapa conceptual del negocio que sustenta la Plataforma Operativa Inteligente. No es documentación técnica. No describe implementaciones, tablas ni servicios. Describe el negocio: sus entidades, sus responsabilidades, sus relaciones y sus límites.

Toda nueva funcionalidad, toda decisión arquitectónica y toda incorporación de un empleado digital debe validarse contra este modelo. Si una propuesta no encuentra su lugar aquí, el modelo debe actualizarse antes de que la funcionalidad se construya.

---

## Principios del Modelo

**1. El dominio del negocio es soberano.**  
La información del negocio pertenece al sistema operativo, no a los canales ni a los agentes de IA. Una cita existe en la Agenda independientemente de si llegó por WhatsApp, fue creada manualmente o la generó un agente.

**2. Los módulos son activables, no obligatorios.**  
Una peluquería canina y una clínica veterinaria comparten el Dominio Operativo. Solo la clínica activa el Dominio Clínico. El sistema no obliga a usar lo que el negocio no necesita.

**3. Los empleados digitales son consumidores del dominio, no sus dueños.**  
Los agentes de IA leen y escriben el dominio. No son la única forma de hacerlo. El sistema funciona completamente si los agentes están desactivados.

**4. Los canales no conocen el dominio directamente.**  
WhatsApp, Email, Dashboard y cualquier canal futuro se comunican con el dominio a través de sus interfaces definidas. Un canal no puede modificar el dominio sin pasar por sus reglas.

**5. El dato del negocio es el activo principal.**  
El historial clínico, las preferencias de grooming, la frecuencia de visitas, los precios acordados: ese dato acumulado es lo que hace valiosa la plataforma. Su integridad es innegociable.

---

## Separación de Dominios

La plataforma opera sobre dos dominios claramente separados:

### Dominio Operativo — Núcleo Universal

Presente en **todos** los tipos de negocio. No puede desactivarse.

Incluye: Negocio, Clientes, Mascotas, Agenda, Servicios, Staff, Finanzas, Automatizaciones e Inventario de productos e insumos (incorporación conceptual y cinco etapas aprobadas el 2026-10-02; implementación verificada en 2.42.0, ver Contexto 13 y su evidencia de publicación).

Una peluquería canina opera completamente dentro de este dominio.

### Dominio Clínico — Módulo Opcional

Se activa únicamente cuando el negocio presta servicios veterinarios. Una peluquería no lo activa. Un centro veterinario sí.

Incluye: Historia Clínica, Vacunas, Tratamientos, Medicamentos, Diagnósticos, Prescripciones, Documentos Clínicos.

**Regla de diseño:** ninguna entidad del Dominio Operativo puede depender de una entidad del Dominio Clínico. La dependencia solo puede existir en la dirección contraria: el Dominio Clínico conoce al Dominio Operativo, pero no al revés.

---

## Bounded Contexts

---

### 1. Contexto: Negocio

**Objetivo**  
Representar la identidad y configuración del establecimiento que opera la plataforma. Es el contexto raíz del que dependen todos los demás.

**Entidades principales**

- **Establecimiento** — La entidad central. Tiene nombre, tipo (clínica veterinaria, centro veterinario, peluquería canina, peluquería felina), configuración regional (zona horaria, moneda, país) y módulos activos.
- **Contacto del establecimiento** — Puede incluir un teléfono de contacto opcional y editable. Es parte de su identidad, independiente del identificador técnico del canal de WhatsApp; actualizarlo no cambia la recepción de mensajes (aclaración aprobada, 2026-10-06).
- **Alta autónoma y acceso administrativo** — El registro de un nuevo establecimiento crea también el primer integrante de Staff con perfil administrador y credencial individual, limitado a ese establecimiento. No concede administración global ni reclama registros anteriores por nombre o correo. Conectar WhatsApp es posterior y opcional: un establecimiento puede operar desde dashboard sin identificador de canal. Corrección solicitada el 2026-10-16; [diseño del recorrido y persistencia](self-service-administrator-registration.md).
- **Modelo comercial seleccionado (2026-10-28)** — Huella Nex cobra el software y la IA gestionada con un cupo mensual por establecimiento; el negocio conecta su propia cuenta/número de WhatsApp y paga a Meta los cargos aplicables. Agotar el cupo de IA no equivale a suspender la suscripción del software ni cambia la unidad de aislamiento Tenant. La implementación local está probada; los cupos iniciales se aceptaron provisionalmente el 29/10, sujetos a validación de costo y ponderaciones antes de activarse. La habilitación externa y oferta comercial definitiva siguen pendientes. [Decisión comercial, ADR 033](../decisions/033-modelo-comercial-dashboard-ia-whatsapp.md).
- **Módulo** — Una capacidad del sistema que el establecimiento puede activar o desactivar. Cada módulo activo habilita contextos adicionales.
- **Configuración del Negocio** — Los parámetros operativos del establecimiento: horarios generales y por tipo de servicio, días hábiles, duración estándar de los servicios, reglas de split de comisiones, mensajes de bienvenida.

**Reconciliación con la implementación (Entregable 6.1, Fase 5 → Fase 6, 2026-07-27)**  
El modelo `Tenant` (`prisma/schema.prisma`) **es** la implementación de esta entidad — no existe, ni existirá, una entidad `Establecimiento` separada ni una entidad `Organización` superior (decisión arquitectónica adoptada al inicio de la Fase 6, ver `docs/PLAN_MAESTRO.md`, sección Fase 6). Estado real de cada campo declarado arriba, verificado contra el código:
- **nombre** — implementado (`Tenant.name`).
- **tipo de negocio** — no existe como campo categórico separado; `activeModules` (Entregable 4.3, Alcance A) cumple esa función operativamente (qué módulos/capacidades están activos determina el comportamiento del establecimiento con mayor precisión que una categoría fija) — **campo declarado aquí considerado redundante, no una brecha pendiente.**
- **módulos activos** — implementado de forma parcial (`Tenant.activeModules`, arreglo plano sin catálogo ni metadata) — suficiente para la necesidad funcional actual; un catálogo real de Módulo con metadata queda en backlog arquitectónico, sin entregable asignado, salvo necesidad futura evidenciada.
- **zona horaria** — no implementado por establecimiento (hoy es una constante global única, `lib/timezone.js`); asignado explícitamente al Entregable 6.2 (Fase 6), no a este entregable.
- **moneda, país** — no implementados; sin consumidor ni requisito funcional evidenciado en ningún entregable cerrado; quedan en backlog arquitectónico transversal, sin fecha.
- **Configuración del Negocio → horarios de atención** — persistido y aplicado por el motor de disponibilidad (`Tenant.businessHours`). El calendario general plano conserva compatibilidad con tenants existentes y sirve de respaldo; `businessHours.services.vet` y `businessHours.services.grooming` pueden sobrescribir por día cada agenda compartida (ADR 012).
- **→ días hábiles** — cubierto implícitamente por el flag `active` por día dentro de `businessHours`; no requiere campo separado.
- **→ duración estándar de servicios** — no existe a nivel de establecimiento; la granularidad por Servicio individual (`Service`) ya es más precisa — no se considera una brecha.
- **→ reglas de split de comisión** — implementado (`Tenant.commissionSplitRate`, Entregable 4.3, Alcance A).
- **→ mensajes de bienvenida** — no implementado; reasignado conceptualmente al backlog del contexto Comunicación (Entregable 3.1, que ya difirió "Plantilla de Mensaje"), fuera del alcance de este contexto.

**Responsabilidades**
- Definir qué tipo de negocio es el establecimiento
- Controlar qué módulos están activos
- Establecer las reglas operativas base que aplican a todos los contextos
- Ser la identidad bajo la cual operan todos los empleados digitales

**Eventos que produce**
- `NegocioConfigurado` — Cuando el establecimiento completa su configuración inicial
- `MóduloActivado` — Cuando se habilita un nuevo módulo
- `MóduloDesactivado` — Cuando se deshabilita un módulo
- `ConfiguraciónActualizada` — Cuando cambia algún parámetro operativo

**Eventos que consume**
- Ninguno. Es el contexto raíz.

**Contextos que conoce**
- Ninguno directamente. Todos los demás contextos lo conocen a él.

**Contextos que NO debe conocer**
- Todos. El Negocio no depende de ningún otro contexto del sistema.

---

### 2. Contexto: Clientes

**Objetivo**  
Gestionar la identidad y la relación del negocio con los propietarios de mascotas. Un Cliente es la persona que contrata los servicios del establecimiento.

**Entidades principales**

- **Cliente** — El propietario de una o más mascotas. Tiene identidad (nombre, teléfono principal, teléfono alternativo, email), dirección, barrio opcional capturado por separado, canal de contacto preferido, y un historial de relación con el negocio. El barrio del contacto puede proponerse al configurar un traslado nuevo, sin reescribir el snapshot de citas ya configuradas ni extraerlo automáticamente de direcciones importadas (petición del responsable, 2026-10-17; `client-neighborhood-form-20261017.md`).
- **Relación con el Negocio** — El vínculo entre el cliente y el establecimiento: fecha de primera visita, frecuencia histórica de visitas, estado de la relación (activo, en riesgo, inactivo, recuperado).
- **Nota del Cliente** — Observaciones internas del equipo sobre el cliente que no pertenecen al expediente de ninguna mascota en particular.

  Precisión operativa del 2026-10-19, solicitada por el responsable: el propietario puede conservar varios teléfonos adicionales, separados de su teléfono principal de identidad; las fichas muestran cada número individualmente. El correo de contacto se retira de la interfaz operativa, sin eliminar datos históricos ni correos de autenticación del personal/administrador. Los identificadores, tarifas y fechas del archivo de importación no son notas del propietario: las visitas pertenecen al historial de la mascota y las notas visibles conservan observaciones útiles. [Diseño y reparación](owner-contact-import-cleanup-20261019.md).

**Responsabilidades**
- Mantener la identidad única de cada propietario
- Registrar y actualizar el historial de la relación
- Detectar y señalar cambios en el patrón de visitas (entrada al riesgo de abandono)
- Ser la fuente de contacto para cualquier comunicación hacia el propietario

**Eventos que produce**
- `ClienteRegistrado` — Cuando se crea un nuevo propietario en el sistema
- `ClienteActualizado` — Cuando cambian los datos de contacto
- `ClienteEnRiesgo` — Cuando el patrón de visitas indica riesgo de abandono
- `ClienteInactivo` — Cuando supera el umbral de inactividad definido por el negocio
- `ClienteReactivado` — Cuando un cliente inactivo vuelve a tener actividad

**Eventos que consume**
- `CitaCompletada` (de Agenda) — Para actualizar la última visita y el patrón
- `TransacciónRegistrada` (de Finanzas) — Para mantener el historial financiero del cliente

**Contextos que conoce**
- Negocio — para aplicar las reglas de inactividad configuradas

**Contextos que NO debe conocer**
- Agenda — no gestiona citas directamente
- Finanzas — no gestiona transacciones directamente
- Dominio Clínico — el cliente no conoce los expedientes clínicos de sus mascotas desde este contexto

---

### 3. Contexto: Mascotas

**Objetivo**  
Gestionar la identidad y el perfil de cada animal que recibe servicios en el establecimiento. La Mascota es la entidad sobre la cual gira toda la operación del negocio.

**Entidades principales**

- **Mascota** — El animal. Tiene identidad (nombre, especie, raza, color, fecha de nacimiento, sexo, si está esterilizado), su propietario, y su estado actual en el sistema.
- **Perfil Operativo de la Mascota** — La información que el equipo necesita para prestar el servicio: precio acordado, observaciones de comportamiento, alertas importantes (agresivo, ansioso, condición especial), foto de referencia.
- **Perfil de Grooming** — Específico para peluquerías: tipo de corte preferido, largo acordado, productos que usa, reacciones a tratamientos previos, observaciones del peluquero. Se activa solo si el negocio presta servicios de grooming.
- **Acuerdo de peluquería y transporte** — El valor del servicio y el recargo de domicilio con recogida y entrega se editan por separado en la ficha de la mascota (simplificación solicitada el 2026-10-17). Se conservan los totales individuales históricos para compatibilidad, sin inventar un desglose desconocido. El transporte queda fuera de la base de comisión; el acuerdo particular prevalece sobre la referencia de zona. Confirmación del responsable, 2026-10-16; ADR 023 y `grooming-transport-simplification.md`. Desde el 2026-10-19 la ficha permite guardar también la modalidad habitual de llegada (centro, recogida y entrega, solo recogida o solo entrega), opcional y sin modificar citas o cobros anteriores; `pet-transport-preference-20261019.md`. Petición posterior del 21/10: guardar precio/domicilio de una cita abierta actualiza también los habituales del expediente de esa mascota, de forma atómica; no reescribe cobros ni comisiones históricos. Excepciones de traslado compartido permanecen por visita. Diseño: [guardado conjunto](grooming-appointment-pet-sync-20261021.md).

**Responsabilidades**
- Mantener la identidad única de cada animal
- Concentrar el conocimiento operativo sobre la mascota (precio, comportamiento, alertas)
- Ser el punto de enlace entre el propietario, los servicios recibidos y (si aplica) el expediente clínico

**Eventos que produce**
- `MascotaRegistrada` — Cuando se crea un nuevo perfil
- `PerfilActualizado` — Cuando cambia información del perfil (precio, observaciones)
- `AlertaActiva` — Cuando se registra una alerta importante sobre la mascota

**Eventos que consume**
- `ClienteRegistrado` (de Clientes) — Para vincular la mascota a su propietario

**Contextos que conoce**
- Clientes — una mascota pertenece a un cliente

**Contextos que NO debe conocer**
- Agenda — no gestiona sus propias citas
- Finanzas — no gestiona sus propios cobros
- Dominio Clínico — el perfil de la mascota es operativo, no clínico. El expediente clínico es un contexto separado que referencia a la mascota, no al revés.

---

### 4. Contexto: Agenda

La [decisión 036](../decisions/036-capacidad-agenda.md) amplía la Disponibilidad para áreas que activan el control simultáneo. La Cita retiene la duración reservada. La Configuración del Negocio limita la ocupación del área y de cada profesional, respetando las habilitaciones de servicio existentes. La agenda compartida sigue vigente por defecto.

**Objetivo**  
Gestionar el tiempo del establecimiento. La Agenda es el corazón de la operación diaria: define cuándo, con quién, para qué mascota y a qué precio se presta cada servicio.

**Entidades principales**

- **Cita** — El evento central. Tiene una fecha y hora, una mascota, un cliente, un servicio, un miembro del staff asignado, un estado (agendada, confirmada, en curso, completada, cancelada, no asistió), un precio, y el tipo de atención (en clínica o domicilio).
- **Precio pendiente fuera de peluquería (24/10/2026)** — Solo Peluquería exige precio antes de completar. Las otras áreas usan su tarifa disponible o conservan precio pendiente hasta Caja, sin crear un cobro ni comisión por cero ficticio. Caja confirma el importe, cobro e inventario atómicamente; la comisión aplicable nace al valorar. El cierre exige valorar las atenciones completadas sin obligación. [ADR 030](../decisions/030-precio-diferido-servicios-no-peluqueria.md).
- **Cobro por artículos fuera de peluquería (24/10/2026)** — Una cita de vacunación puede cobrarse mediante la vacuna/productos elegidos en Inventario, sin imponer un cargo fijo de Vacunación. Fuera de peluquería el componente de servicio es opcional y editable antes de confirmar; los productos no generan comisión por el servicio principal. [ADR 031](../decisions/031-cobro-cita-por-articulos.md).
- **Unicidad diaria y retiro por error (21/10/2026)** — Una mascota puede recibir servicios distintos el mismo día de Colombia; no repetir una cita vigente del mismo servicio. Canceladas/no asistidas liberan esa reserva. Administración/recepción puede retirar desde Agenda una reserva errónea sin atención completada ni antecedentes clínicos, financieros u operativos, conservando snapshot, motivo y responsable inmutables, incluso si se marcó en atención por error. Los duplicados históricos no se retiran automáticamente. [Diseño en cinco etapas](appointment-duplicates-and-removal-20261021.md).
- **Dirección y barrio del traslado** — Petición del responsable, 2026-10-17: la cita de peluquería conserva dirección y barrio por separado para su recogida/entrega. Barrio es un dato logístico opcional, no se infiere desde la dirección ni cambia la tarifa. El editor muestra Valor del domicilio; guardar aplica el importe visible sin casilla adicional, conservando vacío pendiente y cero gratuito. Zonas y alcances anteriores permanecen como datos históricos, sin campos de edición en este formulario. Diseño: `grooming-transport-simple-address-20261017.md`.
- **Asignación de peluquería** — Petición del responsable, 2026-10-17: cuando hay un único peluquero disponible y habilitado para el servicio se asigna automáticamente; con varios candidatos el equipo elige al iniciar o cerrar una atención sin responsable. Se conserva toda asignación explícita, la identidad propia del profesional y los controles de Tenant, capacidad, horario, ausencia y cruce. La asignación anterior al cierre forma parte de la misma transacción que comisión y cobro. Reservas del dashboard y citas anteriores al registrar llegada/inicio reutilizan esas reglas; las lecturas no modifican citas históricas. Diseño: `unique-groomer-assignment-20261017.md`.
- **Notas de la atención de peluquería** — Información operativa de una visita: cuidados especiales, lo observado durante el baño, corte y productos utilizados. Se guarda en la cita y se consulta por mascota en visitas posteriores; no es un expediente clínico. La entrega de la mascota se registra después de completar el servicio, sin volver a completar la cita ni generar cobros o comisiones adicionales. Alcance de mantenimiento del dashboard autorizado el 2026-09-30.
- **Requisito de transporte de peluquería, en definición (2026-10-16)** — La cita debe conservar si el cliente lleva la mascota al centro o solicita recogida/entrega, con referencia de tarifa según zona; el traslado habitual incluye ambos trayectos y admite excepciones de uno solo. Para varias mascotas, el equipo confirma el importe según el caso: no se multiplica o reparte automáticamente. El futuro recorrido de WhatsApp amplía su pregunta de recogida existente y confirma esa elección usando las mismas reglas del dashboard. Transporte al centro no equivale a prestar la peluquería en el domicilio. Tarifas, representación del alcance compartido, comisión e integración contable siguen por concretar; [definición funcional y límites, todavía sin implementación](grooming-transport-functional-definition.md).
- **Disponibilidad** — La representación del tiempo disponible del establecimiento y del staff. Considera horarios de atención, excepciones fechadas de establecimiento (`AgendaException`: festivos, vacaciones, aperturas y cierres especiales), y la duración de los servicios.
- **Bloqueo** — Un período de tiempo no disponible: descanso, cierre especial, ausencia de personal.
- **Lista de Espera** — Clientes que quieren un servicio en un horario no disponible. Se activan automáticamente cuando surge disponibilidad.

**Responsabilidades**
- Mantener el estado real del calendario del negocio
- Calcular disponibilidad considerando staff, servicios y bloqueos
- Gestionar el ciclo de vida completo de una cita (desde agendada hasta completada o cancelada)
- Ser la fuente de verdad sobre qué pasará hoy, esta semana, este mes

**Eventos que produce**
- `CitaAgendada` — Cuando se crea una nueva cita
- `CitaConfirmada` — Cuando el cliente confirma asistencia
- `CitaIniciada` — Cuando el servicio comienza
- `CitaCompletada` — Cuando el servicio finaliza
- `CitaCancelada` — Cuando una cita se cancela (con razón)
- `CitaNoAsistió` — Cuando el cliente no llegó
- `DisponibilidadLiberada` — Cuando una cancelación libera un horario

**Eventos que consume**
- `ClienteRegistrado` (de Clientes) — Para poder agendar para ese cliente
- `MascotaRegistrada` (de Mascotas) — Para poder agendar para esa mascota
- `ServicioActualizado` (de Servicios) — Para conocer la duración y precio del servicio
- `MóduloActivado` (de Negocio) — Para ajustar las reglas de agendamiento

**Contextos que conoce**
- Clientes — para quién es la cita
- Mascotas — para qué animal es la cita
- Servicios — qué se va a prestar
- Staff — quién lo va a prestar
- Negocio — cuáles son las reglas del calendario

**Contextos que NO debe conocer**
- Finanzas — la Agenda no cobra. Notifica que un servicio fue completado; Finanzas registra la transacción.
- Dominio Clínico — la Agenda no sabe si una cita es clínica o de grooming a nivel de expediente.
- Empleados Digitales — la Agenda no sabe si quien agendó fue un humano o un agente.

---

### 5. Contexto: Servicios

**Objetivo**  
Definir el catálogo de lo que el establecimiento ofrece, a qué precio y bajo qué condiciones. Los Servicios son la oferta del negocio.

**Entidades principales**

- **Servicio** — Una prestación que ofrece el establecimiento. Tiene nombre, categoría (grooming, veterinaria, estética, otro), duración estándar, precio base, y si aplica split de comisión. El indicador «Requiere cita» habilita su reserva cuando está activo. En el dashboard, servicios de categoría Otros habilitados para cita reutilizan la agenda y el personal veterinarios, conservando su categoría comercial y su regla de comisión; no se crea una tercera agenda. Corrección solicitada el 22/10/2026 al detectar Vacunación oculta: [diseño y límites](bookable-other-services-20261022.md).
- **Regla de Precio** — Las variaciones del precio base según contexto: precio por raza, precio por tamaño, precio acordado con un cliente específico o con una mascota específica. El precio acordado por mascota tiene prioridad sobre todas las demás reglas.
- **Categoría de Servicio** — Clasifica las prestaciones. La regla histórica de reparto por categoría se conserva únicamente para servicios sin indicador individual configurado. Por solicitud del responsable, 2026-10-19, cada servicio puede activar reparto porcentual o ser directo al centro; el porcentaje corresponde al contrato de la persona, no a un 50/50 universal. [ADR 028](../decisions/028-contrato-persona-reparto-servicio.md).

**Responsabilidades**
- Mantener el catálogo actualizado de servicios disponibles
- Agrupar el catálogo por categoría. Retirar un servicio conserva sus referencias; por petición de Administración (2026-10-06), un servicio retirado sin citas, reglas de precio ni capacidades de personal puede eliminarse definitivamente con confirmación explícita. Nunca se elimina en cascada ni se borra su auditoría. Ver `../history/designs/service-catalog-retirement-cleanup-20261006.md`.
- Resolver el precio correcto para una combinación de servicio + mascota + cliente
- Proveer la duración de cada servicio para el cálculo de disponibilidad en Agenda

**Eventos que produce**
- `ServicioCreado` — Cuando se agrega un nuevo servicio al catálogo
- `ServicioActualizado` — Cuando cambia precio o duración
- `ServicioDesactivado` — Cuando un servicio deja de ofrecerse

**Eventos que consume**
- `MóduloActivado` (de Negocio) — Para habilitar categorías de servicios según el tipo de negocio

**Contextos que conoce**
- Negocio — para las reglas de categorización y split

**Contextos que NO debe conocer**
- Agenda — no gestiona las citas de sus servicios
- Finanzas — no gestiona los cobros de sus servicios
- Clientes ni Mascotas directamente — las reglas de precio específicas por cliente/mascota se resuelven internamente cuando Agenda solicita el precio

---

### 6. Contexto: Staff

**Objetivo**  
Gestionar el equipo humano del establecimiento: quiénes son, qué hacen, cuándo están disponibles y qué generan en comisiones.

**Entidades principales**

- **Miembro del Staff** — Una persona que trabaja en el establecimiento. Tiene nombre, rol (veterinario, peluquero, recepcionista, administrador), horario de trabajo, y si genera comisiones.
  - Tipo de contrato configurable, 2026-10-19: Fijo no participa en reparto porcentual; Prestación de servicios tiene porcentaje profesional configurable y complemento automático para el centro. Los perfiles anteriores quedan sin configurar y conservan la regla previa hasta revisión administrativa. No se infiere contrato por profesión ni se modelan pagos de nómina. [ADR 028](../decisions/028-contrato-persona-reparto-servicio.md).
  - Ampliación de Administración del 2026-10-16: al registrar un integrante se eligen sus habilitaciones de acceso. La habilitación administrativa del establecimiento puede concederse explícitamente a un profesional sin cambiar su perfil, su compatibilidad de servicios ni su regla de comisión. Esta autoridad nunca concede superadministración ni acceso a otros establecimientos. Diseño: [Alta de integrantes con permisos](team-registration-permissions.md).
- **Disponibilidad del Staff** — Cuándo está disponible para atender. Considera su horario base, ausencias programadas y ausencias imprevistas.
  - Ampliación de Administración aceptada el 2026-10-07 (ADR 018): una jornada puede tener varias franjas diarias. Una ausencia se puede anular con motivo y autor autenticado, conservando sus datos originales; corregirla anula el original y crea un reemplazo vinculado, en una operación atómica. Solo ausencias vigentes afectan la disponibilidad.
- **Comisión** — El registro de lo que genera un miembro del staff por cada servicio prestado. Se calcula automáticamente según las reglas del negocio cuando una cita es completada.
  - ADR 029: los servicios adicionales pagados en Caja conservan su identidad de servicio, área y profesional. Su check de reparto y el contrato individual determinan la comisión de cada línea, aunque acompañe una consulta de otra área. Commission tiene exactamente un origen: cita principal o línea pagada; no ambos. Productos, domicilio y servicios directos no generan una parte adicional para el profesional. La tasa queda congelada y la corrección mantiene anulación más reemplazo. La atribución histórica exige servicio, profesional y motivo explícitos, sin inferir por descripción ni modificar comprobantes o cierres oficiales.
  - ADR 028: al completarse la atención se congela la tasa efectiva del contrato/servicio. Actualizar un porcentaje o desactivar el reparto de un servicio no reinterpreta filas anteriores; corregir el valor cobrado conserva la tasa histórica mediante anulación y reemplazo. Productos, traslado y extras de POS mantienen su alcance previo en esta mejora.
- **Liquidación** — El resumen de comisiones en un período determinado. Es la entidad que reemplaza el cálculo manual del split.
- **Capacidad del Staff** — Qué servicios está habilitado a prestar un miembro del staff. No todo peluquero presta todos los servicios de grooming, ni todo veterinario presta todos los servicios clínicos; esta entidad hace explícita esa relación en vez de asumirla. Es la base sobre la que se apoyarán capacidades futuras: asignación inteligente de citas, planificación de disponibilidad por capacidad, y la actuación de Empleados Digitales que necesiten saber a quién pueden asignar una tarea.
  - ADR 018: el operador elige entre servicios compatibles con el perfil y selección específica. Una selección vacía impide asignar servicios. El modo de compatibilidad anterior se conserva hasta que el operador configure expresamente esta opción. Las capacidades no conceden permisos de acceso al aplicativo; los servicios deben pertenecer al mismo establecimiento y área compatible.

**Responsabilidades**
- Mantener el roster del equipo y su disponibilidad
- Registrar automáticamente las comisiones por cada servicio completado
- Generar liquidaciones por período sin intervención manual
- Proveer disponibilidad a Agenda para la asignación de citas
- Mantener qué servicios está habilitado a prestar cada miembro del staff

**Eventos que produce**
- `StaffRegistrado` — Cuando se incorpora un nuevo miembro
- `DisponibilidadActualizada` — Cuando cambia el horario o hay una ausencia
- `ComisiónRegistrada` — Cuando se calcula la comisión de un servicio completado
- `LiquidaciónGenerada` — Al cierre de un período
- `CapacidadAsignada` — Cuando se habilita a un miembro del staff para prestar un servicio
- `CapacidadRevocada` — Cuando deja de estar habilitado para prestarlo

**Eventos que consume**
- `CitaCompletada` (de Agenda) — Para registrar la comisión automáticamente

**Contextos que conoce**
- Negocio — para las reglas de comisión configuradas
- Servicios — para conocer la categoría del servicio y aplicar la regla correcta

**Contextos que NO debe conocer**
- Clientes ni Mascotas — el staff atiende, pero quién es el cliente o la mascota no es responsabilidad de este contexto
- Finanzas — el Staff registra comisiones, no transacciones con clientes. Finanzas consolida.

---

### 7. Contexto: Finanzas

**Objetivo**  
Registrar y consolidar todo el movimiento económico del negocio. Es el contexto que responde a la pregunta: ¿cuánto entró, cuánto salió y a quién le corresponde qué?

**Entidades principales**

- **Transacción** — Cada movimiento de dinero: un cobro por servicio, un gasto operativo, un ingreso adicional. Tiene monto, categoría, método de pago, quién la registró y si está vinculada a una cita.
- **Cobro** — La especialización de Transacción vinculada a una cita completada. Al finalizar se conserva una obligación pendiente (`paidAt` nulo); Caja reconoce el ingreso al confirmar el dinero recibido, en esa misma fila y con la fecha real de pago. Servicio y domicilio se conservan separados y la comisión excluye transporte. No se crea una segunda entidad de Cobro. Autorización explícita del responsable, 2026-10-17; ADR 024. Los registros históricos con fecha de pago se conservan. Continuación autorizada del mismo día, ADR 025: un único carrito de la cita propone servicio y domicilio como valores editables y admite productos/servicios adicionales. Confirmar guarda el total final en la obligación existente, junto con inventario y corrección de comisión por anulación/reemplazo cuando cambia la peluquería principal. La tarifa habitual y el snapshot original de cita se conservan; el recibo identifica lo cobrado. Extras independientes y domicilio quedan fuera de esa comisión. Cierres y liquidaciones oficiales siguen bloqueando cambios de bases consolidadas.
- **Pago mixto (24/10/2026)** — Un único ingreso puede recibirse en efectivo y transferencia simultáneamente. Conserva dos importes positivos cuya suma es el total, sin duplicar cobro, stock ni comisión. Comprobante y reportes muestran el reparto; los pagos y cierres anteriores no se reescriben. No representa crédito ni abonos posteriores. [ADR 032](../decisions/032-pago-mixto-efectivo-transferencia.md).
- **Gasto** — Un egreso del negocio. Tiene categoría (insumos, nómina, servicios, otro) y un responsable.
- **Cierre del Día** — El resumen consolidado de un día: total de ingresos recibidos por fecha de pago, egresos, desglose de comisiones por miembro del staff y neto del negocio. Una obligación pendiente no suma ingreso ni impide cerrar por sí misma; la integridad verifica que la cita completada tenga su obligación activa. Las comisiones conservan la fecha de prestación, sin modificarse al cobrar después (ADR 024).
- **Base de caja** — Efectivo confirmado al abrir una jornada, separado de ingresos y gastos. Solicitud del 22/10/2026: al cerrar se declara el efectivo dejado para la siguiente jornada; su importe se sugiere y confirma al volver a abrir. El cierre congela ambos datos; cierres anteriores sin captura los conservan desconocidos. Reportes muestran la participación generada de profesionales y el saldo posterior a reservarla, sin inventar pagos ni recalcular contratos históricos. [Diseño aprobado en cinco etapas](cash-opening-and-professional-reports-20261022.md).
- **Reserva de comisiones en Caja (2026-10-19)** — Por petición del responsable, el cierre muestra automáticamente el saldo después de reservar la parte del profesional. Se deriva de `netAmount` menos el `staffShare` congelado en `staffBreakdown`; no cambia el significado histórico de ingresos menos gastos ni registra un pago no confirmado. Se consulta por período diario, semanal, quincenal o mensual. La conciliación de dinero entregado al profesional no se infiere de este descuento. Diseño: `beta-cash-close-inventory-delivery-20261019.md`.
- **Período Financiero** — Agrupación de cierres del día para reportes semanales o mensuales.

**Responsabilidades**
- Registrar todos los movimientos económicos del negocio
- Consolidar en el cierre el split de comisiones ya calculado por Staff — *corregido por el ADR 007 (Decisión 5): el split lo calcula el contexto Staff al registrar la Comisión (implementación real desde el Entregable 2.2); Finanzas consume `ComisiónRegistrada` para el desglose del cierre, no recalcula*
- Generar el cierre del día como acción explícita del operador — *precisado por el Entregable 2.3: el cierre es un comando de Administración, no una automatización*
- Proveer reportes financieros sin necesidad de exportar datos

**Eventos que produce**
- `TransacciónRegistrada` — Cuando se registra cualquier movimiento
- `CierreDíaGenerado` — Al final del día operativo
- `LiquidaciónPendiente` — Cuando hay comisiones sin liquidar

**Eventos que consume**
- `CitaCompletada` (de Agenda) — Para generar el cobro del servicio
- `ComisiónRegistrada` (de Staff) — Para incluirla en el cierre del día
- `ConfiguraciónActualizada` (de Negocio) — Para actualizar las reglas de split

**Contextos que conoce**
- Negocio — para las reglas de split y categorización financiera
- Staff — para consolidar comisiones en el cierre

**Contextos que NO debe conocer**
- Clientes ni Mascotas directamente — la transacción referencia a una cita, no al cliente
- Agenda directamente — escucha eventos, no llama a Agenda
- Dominio Clínico — los gastos clínicos son gastos operativos, no un concepto diferente

---

### 8. Contexto: Automatizaciones

**Objetivo**  
Definir las reglas que hacen que el sistema actúe solo, sin intervención humana, cuando ocurre algo en el dominio. Las Automatizaciones son la inteligencia reactiva del OS.

**Entidades principales**

- **Regla de Automatización** — La unidad fundamental. Tiene un disparador (qué evento del OS la activa), una condición (filtros que deben cumplirse), una acción (qué debe ocurrir) y un canal (por dónde se ejecuta la acción).
- **Disparador** — El evento del dominio que activa la regla. Ejemplos: "Cita agendada", "Mascota en riesgo de abandono", "Vacuna próxima a vencer", "Cierre del día generado".
- **Acción** — Lo que el sistema hace cuando se cumple la regla. Ejemplos: "Enviar recordatorio al cliente", "Notificar al staff", "Asignar tarea a un empleado digital", "Generar reporte".
- **Plantilla de Automatización** — Una combinación predefinida de disparador + condición + acción que el negocio puede activar sin configurarla desde cero.
- **Historial de Ejecuciones** — El registro de cada vez que una regla se ejecutó: cuándo, qué la disparó, qué acción tomó, si fue exitosa.

**Responsabilidades**
- Escuchar eventos del dominio y determinar si alguna regla aplica
- Ejecutar las acciones correspondientes a través del canal apropiado
- Registrar cada ejecución para auditoría
- Permitir que el negocio configure sus propias reglas sin programación

**Eventos que produce**
- `AcciónEjecutada` — Cuando una regla se activa y completa su acción
- `AcciónFallida` — Cuando la ejecución falla y requiere atención

**Eventos que consume**
- Prácticamente todos los eventos del dominio: `CitaAgendada`, `CitaCompletada`, `ClienteInactivo`, `CierreDíaGenerado`, etc.

**Contextos que conoce**
- Todos — es el contexto que conecta los eventos de todos los demás con las acciones
- Comunicación — para ejecutar las notificaciones correspondientes

**Contextos que NO debe conocer**
- La lógica interna de ningún contexto. Escucha eventos y ejecuta acciones. No modifica directamente entidades de otros contextos.

---

### 9. Contexto: Empleados Digitales

**Especializaciones operativas aprobadas — 2026-10-14.** El Asistente Financiero y el Asistente de Administración e Inventario son especializaciones de Empleado Digital dentro de este contexto. Consultan los contratos existentes de Finanzas e Inventario y preparan, respectivamente, gastos y entradas. El operador autenticado revisa y confirma una propuesta concreta antes de cualquier registro. La misma confirmación recupera su recibo original; nunca crea una segunda operación. La solicitud recuperable, sus revisiones inmutables, el recibo y la intención de publicación son soporte técnico de Tarea y Decisión, sin crear otro contexto ni duplicar saldos, movimientos o gastos. Tenant y operador delimitan cada atención. Diseño aprobado en las [cinco etapas](digital-employees-physical-schema.md); [implementación y evidencia local](../history/ENTREGABLE_EMPLEADOS_OPERATIVOS_COMPLETION_REPORT.md).

**Ampliación de canal aprobada e implementada localmente — 2026-10-15.** Los mismos empleados operativos atienden al propietario y al personal autorizado por WhatsApp mediante identidad verificada, modo negocio separado y confirmación explícita. La atención conserva dueño, Tenant, revisión y recibo al cambiar entre dashboard y WhatsApp; no agrega operaciones de negocio ni permisos. Están aprobadas [Etapa 1](operational-employees-whatsapp-functional-definition.md), [Etapa 2](operational-employees-whatsapp-use-cases.md), [Etapa 3](operational-employees-whatsapp-technical-design.md), [Etapa 4](operational-employees-whatsapp-persistence-model.md) y [Etapa 5](operational-employees-whatsapp-physical-schema.md). La función permanece deshabilitada por defecto; [evidencia y límites locales](../history/ENTREGABLE_EMPLEADOS_OPERATIVOS_WHATSAPP_COMPLETION_REPORT.md).

**Objetivo**  
Representar a los agentes de IA como entidades del sistema con responsabilidades, estado y auditoría. Los Empleados Digitales son trabajadores del OS, no el OS en sí mismo.

**Entidades principales**

- **Empleado Digital** — Un agente de IA con una especialización definida (Recepcionista, Coordinador de Agenda, Asistente Clínico, etc.), un estado (activo, pausado, en escalación), y un conjunto de responsabilidades delimitadas.
- **Tarea del Agente** — Lo que un empleado digital está ejecutando en un momento dado. Tiene origen (qué canal o evento la generó), estado (en proceso, completada, escalada), y resultado.
- **Decisión del Agente** — El registro de cada acción tomada por un empleado digital: qué input recibió, qué razonó, qué acción tomó. Permite auditar el comportamiento del agente.
- **Escalación** — Cuando un empleado digital no puede o no debe resolver algo solo, genera una escalación: una tarea asignada a un humano específico, con contexto completo. La escalación es una entidad del OS, no un estado de conversación.
- **Límite de Autonomía** — La configuración que define hasta dónde puede actuar un empleado digital sin confirmación humana. Ejemplo: puede agendar citas pero no puede cancelarlas sin aprobación.

**Responsabilidades**
- Ejecutar tareas específicas dentro de sus responsabilidades asignadas
- Leer y escribir el dominio a través de sus interfaces definidas
- Generar escalaciones cuando algo supera su autonomía
- Registrar cada decisión tomada para auditoría del equipo humano
- Nunca sustituir al humano en decisiones que superen su límite de autonomía

**Eventos que produce**
- `TareaCompletada` — Cuando un agente resuelve algo
- `EscalaciónGenerada` — Cuando algo supera su autonomía
- `DecisiónRegistrada` — Registro interno de cada acción (siempre)

**Eventos que consume**
- Eventos de todos los canales que lo activan
- Eventos del dominio cuando está en modo proactivo (Fase 4)

**Contextos que conoce**
- Todos los del Dominio Operativo — para poder leer y escribir el negocio
- Dominio Clínico — solo el Asistente Clínico IA
- Comunicación — para enviar respuestas por el canal apropiado

**Contextos que NO debe conocer**
- Automatizaciones — los empleados digitales son una de las posibles acciones que una automatización puede ejecutar, pero un empleado digital no gestiona automatizaciones.

---

### 10. Contexto: Comunicación

**Objetivo**  
Ser la capa de abstracción entre el dominio y los canales externos. Ningún otro contexto debe conocer cómo funciona WhatsApp, el email o cualquier otro canal. Solo Comunicación lo sabe.

**Entidades principales**

- **Canal** — Un medio de comunicación disponible: WhatsApp, Email, Dashboard (notificación interna), Portal del Cliente, SMS. Cada canal tiene sus capacidades (texto, audio, imagen, documentos) y sus restricciones.
- **Aislamiento de la conexión única de WhatsApp (2026-10-28)** — La conexión global del entorno solo sirve al Tenant activo identificado por su línea técnica configurada. Tener un `Channel` propio o carecer de línea no concede uso de una conexión ajena. El canal global heredado requiere esa misma correspondencia explícita al enviar; no implica que la conexión autónoma de múltiples líneas esté implementada. [Contención HN-04 y límites](whatsapp-single-line-isolation-hn04-20261028.md).
- **Mensaje** — Una comunicación enviada o recibida. Tiene canal, origen (cliente, agente, sistema), destino, contenido, estado de entrega y marca de tiempo. Ampliación aprobada e implementada localmente el 2026-10-15: también comprende mensajes de un operador interno verificado; no se representan como mensajes de un cliente ficticio. La representación técnica privada es `OperatorMessage`.
- **Conversación** — El hilo de mensajes entre el sistema y un cliente a través de un canal en un período de tiempo. Una conversación tiene un estado (activa, en espera de respuesta humana, cerrada) y puede estar asignada a un empleado digital o a un humano. Ampliación aprobada e implementada localmente el 2026-10-15: una atención interna tiene como participante al operador verificado y queda separada de la conversación de cliente, aunque compartan número. No expone datos internos en el historial, memoria ni bandeja de clientes. `Conversation` conserva su cliente obligatorio; `OperatorThread` representa la atención privada sin inventar clientes. Ver [definición aprobada](operational-employees-whatsapp-functional-definition.md).
- **Atención humana compartida (2026-10-01, ADR 014)** — La asignación humana se persiste con identidad, nombre, rol y versión. Solo el responsable responde; un administrador puede asumir explícitamente una conversación ajena. Devolver a la IA libera esa asignación. Cada nuevo mensaje manual conserva la identidad autenticada de su autor; el histórico sin autor identificado no se atribuye retroactivamente. Veterinario, recepción y peluquero utilizan la bandeja según sus responsabilidades; el administrador conserva acceso clínico y administrativo en una sola identidad. Es implementación de la asignación ya conceptualizada, sin nuevas reglas de Agenda o Finanzas.
- **Notificación** — Un mensaje saliente generado por el sistema (no en respuesta a algo). Puede ser resultado de una automatización, de un empleado digital, o de una acción manual del equipo.
- **Plantilla de Mensaje** — Textos reutilizables con variables del dominio. "Hola {nombre}, te recordamos tu cita para {mascota} el {fecha} a las {hora}."

**Responsabilidades**
- Recibir mensajes entrantes de cualquier canal y enrutarlos al empleado digital o humano apropiado
- Enviar notificaciones y mensajes salientes por el canal correcto para cada cliente
- Mantener el historial de comunicaciones vinculado al cliente
- Ampliación funcional aceptada el 2026-10-15, pendiente de implementación: mantener también el historial interno vinculado al operador y Tenant autorizados, sin trasladarlo al cliente ni conceder autoridad a partir de un teléfono de contacto. Toda entrega privada requiere acceso vigente del destinatario.
- Aislar completamente la lógica de cada canal del resto del dominio

**Eventos que produce**
- `MensajeRecibido` — Cuando llega un mensaje de cualquier canal
- `MensajeEnviado` — Cuando el sistema envía una comunicación
- `ConversaciónEscalada` — Cuando una conversación pasa de un agente a un humano

**Eventos que consume**
- `AcciónEjecutada` (de Automatizaciones) — Para enviar la notificación correspondiente
- `TareaCompletada` (de Empleados Digitales) — Para enviar la respuesta al cliente
- `EscalaciónGenerada` (de Empleados Digitales) — Para notificar al humano responsable
- `CitaAgendada`, `CitaConfirmada`, etc. — Para las notificaciones automáticas de agenda

**Contextos que conoce**
- Clientes — para saber a quién pertenece cada mensaje
- Empleados Digitales — para enrutar mensajes entrantes al agente correcto

**Contextos que NO debe conocer**
- Agenda, Finanzas, Mascotas directamente — solo recibe instrucciones a través de eventos. No llama a esos contextos para generar sus propios mensajes.

---

### 11. Contexto: Operación Clínica *(Módulo Opcional — Dominio Clínico)*

**Objetivo**  
Gestionar el historial médico de cada animal. Se activa únicamente en establecimientos que prestan servicios veterinarios. Una peluquería canina nunca activa este contexto.

**Entidades principales**

- **Historia Clínica** — El expediente completo de una mascota. Agrupa todas las entidades clínicas bajo una identidad única vinculada a la mascota.
- **Corrección de Registro Clínico** — Constancia inmutable de una modificación: conserva las versiones anterior y nueva, el motivo, la identidad del autor y la fecha. Una nueva visita crea una consulta nueva; una corrección nunca sustituye una visita ni borra la versión anterior. Reconciliación de mantenimiento del dashboard autorizada el 2026-09-30: `MedicalRecord` continúa representando el registro por consulta y `MedicalRecordRevision` conserva sus correcciones. Los registros históricos existentes parten de la versión 1; no se reconstruyen ni inventan cambios anteriores.
- **Consulta** — Un episodio clínico. Tiene fecha, motivo de consulta, hallazgos, diagnóstico, plan de tratamiento y las notas del veterinario. Es la unidad básica de la historia clínica.
- **Vacuna** — El registro de una vacuna aplicada o programada. Tiene tipo, fecha de aplicación, lote, próxima dosis y el veterinario que la aplicó.
- **Tratamiento** — Una intervención clínica en curso. Tiene duración, medicamentos asociados, instrucciones para el propietario y seguimiento.
- **Medicamento Prescrito** — Un medicamento indicado en una consulta. Tiene nombre, dosis, frecuencia, duración y si requiere receta oficial.
- **Prescripción** — El documento formal que agrupa los medicamentos indicados en una consulta. Puede ser impresa o digital.
- **Documento Clínico** — Cualquier documento relacionado con la historia: resultados de laboratorio, imágenes diagnósticas, certificados de vacunación, autorizaciones quirúrgicas.
- **Alerta Clínica** — Una condición activa que el equipo debe conocer antes de cualquier atención: alergia a medicamento, condición crónica, contraindicación.

**Responsabilidades**
- Mantener el historial médico completo y ordenado cronológicamente
- Generar alertas cuando hay condiciones activas relevantes para la próxima atención
- Producir documentos oficiales: certificados de vacunación, prescripciones
- Registrar todos los hallazgos clínicos con su autor y fecha

**Eventos que produce**
- `ConsultaRegistrada` — Cuando se completa una consulta clínica
- `VacunaAplicada` — Cuando se registra una vacuna
- `VacunaPróxima` — Cuando una vacuna programada está próxima a su fecha
- `AlertaClínicaActiva` — Cuando se registra una condición que requiere atención
- `TratamientoIniciado` / `TratamientoFinalizado`

**Eventos que consume**
- `CitaCompletada` (de Agenda) — Para abrir el registro de la consulta correspondiente
- `MascotaRegistrada` (de Mascotas) — Para crear la historia clínica de la nueva mascota

**Contextos que conoce**
- Mascotas — la historia clínica pertenece a una mascota específica
- Staff — el veterinario que registra la consulta
- Agenda — referencia la cita de la que proviene la consulta

**Contextos que NO debe conocer**
- Finanzas — un diagnóstico no conoce su precio
- Comunicación — la notificación al propietario la gestiona Comunicación, no Operación Clínica
- Empleados Digitales directamente — el Asistente Clínico IA lee la Historia Clínica, pero este contexto no lo invoca

---

### 12. Contexto: Eventos

**Añadido por el Entregable 3.0 (Fase 3, 2026-07-03).** Diseño completo, invariantes y decisiones diferidas en `docs/architecture/use-cases/infraestructura-de-eventos.md` y `docs/architecture/technical-design/infraestructura-de-eventos*.md`; cierre en `docs/history/ENTREGABLE_3_0_GATE_REVIEW.md`.

**Objetivo**
Dar identidad, inmutabilidad y trazabilidad de negocio al hecho de que "algo ocurrió en el dominio", para que cualquier contexto pueda reaccionar sin conocer la lógica interna de quien lo produjo, y para que esa reacción quede auditada.

**Entidades principales**
- **Evento de Dominio** — el hecho mismo. Inmutable desde su creación; válido por el solo hecho de haber ocurrido, sin depender de la existencia de consumidores.
- **Entrega de Evento** — certifica si un consumidor determinado recibió un Evento de Dominio y con qué resultado.
- **Tipo de Evento Catalogado** — el vocabulario oficial de disparadores posibles, global al sistema (no pertenece a ningún tenant).

**Responsabilidades**
- Certificar todo hecho de negocio producido por cualquier contexto como Evento de Dominio.
- Mantener el Catálogo de Eventos.
- Constatar, para cada consumidor legítimo, si el hecho fue puesto a su disposición.

**Eventos que produce**
- `EventoDeDominioRegistrado`, `EntregaFallida`

**Contextos que conoce**
- Ninguno en su lógica interna — solo el contrato tipo+payload de quien publica.

**Contextos que NO debe conocer**
- La lógica interna de ningún contexto productor ni consumidor. No decide qué debe pasar cuando ocurre un evento — eso es exclusivo de Automatizaciones (§8). No es Comunicación (§10): Eventos es comunicación interna entre contextos, nunca hacia canales externos.

---

### 13. Contexto: Inventario de productos e insumos

**Incorporación conceptual solicitada y aceptada el 2026-10-02.** Inventario deja de ser únicamente una capacidad diferida porque el responsable del producto requiere existencias y catálogo para medicamentos, mercancía de Pet shop e insumos. Estado: cinco etapas aprobadas e implementación local en 2.42.0. Ver [informe de implementación](../history/ENTREGABLE_INVENTARIO_COMPLETION_REPORT.md); publicación 2.42.0 y migraciones de Inventario certificadas el 2026-10-05 en el [informe VPS](../history/RELEASE_2_42_0_VPS_20261005.md). Los ajustes posteriores de Inventario se publicaron en [2.43.0](../history/RELEASE_2_43_0_VPS_20261005.md). Ver [ADR 015](../decisions/015-inventario-productos-insumos.md), [diseño de Inventario](inventory-workspace.md), [arquitectura aprobada](inventory-technical-design.md), [persistencia aprobada](inventory-persistence-model.md) y [esquema físico aprobado](inventory-physical-schema.md).

**Objetivo**
Conocer y mantener trazabilidad de la mercancía física del Establecimiento, tanto para vender como para utilizar al prestar servicios.

**Entidades conceptuales**
- **Producto de Inventario** — Artículo físico con identidad, categoría, presentación, usos, costo y precio cuando se vende. Es la concreción de `InventoryItem`; se persiste como `InventoryProduct`.
- **Lote** — Identificación de unidades de un producto y de su vencimiento cuando se requiera trazabilidad.
- **Movimiento de Inventario** — Hecho físico con producto, cantidad, origen, fecha, responsable y motivo. Comprende entrada, salida por venta, consumo, ajuste y devolución; su corrección conserva el antecedente mediante otro movimiento.
- **Existencias y disponibilidad** — Cantidades físicas y cantidades habilitadas para salida. No son sinónimos cuando una mercancía está vencida o no es apta.

**Responsabilidades y límites**
- Gestionar catálogo, existencias, lotes y alertas del mismo Tenant.
- Distinguir producto físico de servicio prestado. Registrar un baño o consulta no consume automáticamente mercancía ni genera otro cobro.
- Distinguir anulación financiera de devolución física. Finanzas conserva su autoridad sobre dinero y cierres; Inventario sobre mercancía.
- El [margen de productos](../decisions/037-guia-y-margen.md) es una lectura administrativa de cobros activos y costos históricos de las unidades vendidas. El resultado estimado del negocio descuenta el costo trazable del saldo posterior a comisiones cuando los gastos permiten separarlo. Ningún indicador modifica existencias, gastos, cierres ni comisiones.
- Mantener datos independientes del canal, de la IA y de la historia clínica. Las autorizaciones y reglas concretas de módulos, unidades y lotes, arquitectura y persistencia están aprobadas; el esquema físico requiere aprobación antes de implementar.

**Precisión de registro y corrección — 2026-10-20, validación local:** el alta puede
incluir una entrada inicial atómica. Corregir cantidad y costo conserva el hecho
original mediante reversión y nueva entrada en el mismo lote; una entrada cuyo
lote ya tuvo salidas requiere revisión por conteo físico. Un producto equivocado,
desactivado, sin saldo ni uso, puede retirarse del catálogo conservando su
identidad y auditoría. Código y barras quedan disponibles para un alta correcta.
Las cinco etapas y restricciones están en [registro y correcciones de
inventario](inventory-registration-corrections.md). Publicación pendiente.

**Relaciones conceptuales**
Negocio y Staff aportan establecimiento, módulos e identidad autorizada. La capa de aplicación coordina venta y stock con Finanzas mediante la unidad de trabajo aprobada en la Etapa 3, sin trasladar reglas de stock a las rutas HTTP ni crear otro bounded context POS. Una atención puede aportar una referencia de consumo, sin que Inventario lea o escriba historia clínica. El modelo de persistencia de Etapa 4 está aprobado; el esquema físico de Etapa 5 fue aprobado y está implementado localmente.

---

## Mapa de Contextos

El mapa histórico siguiente conserva las relaciones de los contextos construidos anteriormente. Para el Contexto 13, la arquitectura aprobada define coordinación desde la capa de aplicación hacia Inventario y Finanzas mediante contratos y una unidad de trabajo compartida. El diagrama de [Etapa 3](inventory-technical-design.md) documenta esas dependencias; su integración ejecutable se verificó localmente en 2.42.0.

```
┌─────────────────────────────────────────────────────────────┐
│                         NEGOCIO                             │
│           (identidad, módulos, configuración)               │
└──────────────────────────┬──────────────────────────────────┘
                           │ (todos los contextos lo conocen)
         ┌─────────────────┼──────────────────────┐
         │                 │                      │
┌────────▼──────┐  ┌───────▼───────┐  ┌──────────▼────────┐
│   CLIENTES    │  │   MASCOTAS    │  │    SERVICIOS       │
│  (propietarios│  │  (animales,   │  │  (catálogo,        │
│   y relación) │  │   perfiles)   │  │   precios)         │
└────────┬──────┘  └───────┬───────┘  └──────────┬─────────┘
         │                 │                      │
         └─────────────────▼──────────────────────┘
                           │
              ┌────────────▼────────────┐
              │          AGENDA         │
              │    (tiempo, citas,      │
              │     disponibilidad)     │
              └──────┬──────────┬───────┘
                     │          │
          ┌──────────▼──┐  ┌────▼──────────┐
          │    STAFF    │  │   FINANZAS    │
          │(equipo,     │  │(transacciones,│
          │ comisiones) │  │ cierres)      │
          └─────────────┘  └───────────────┘
                     │
    ┌────────────────▼────────────────────────┐
    │            AUTOMATIZACIONES             │
    │    (reglas: si X entonces Y por Z)      │
    └────────────────┬────────────────────────┘
                     │
         ┌───────────▼────────────┐
         │   EMPLEADOS DIGITALES  │
         │  (agentes, tareas,     │
         │   decisiones, escals.) │
         └───────────┬────────────┘
                     │
         ┌───────────▼────────────┐
         │      COMUNICACIÓN      │
         │  (canales, mensajes,   │
         │   conversaciones)      │
         └────────────────────────┘
                     │
     ┌───────────────┼───────────────┐
     ▼               ▼               ▼
 WhatsApp        Dashboard       Email / otros


── MÓDULO OPCIONAL (Dominio Clínico) ──────────────────────────

              ┌─────────────────────┐
              │  OPERACIÓN CLÍNICA  │
              │ (historia, vacunas, │
              │  diagnósticos, rx)  │
              └──────────┬──────────┘
                         │ (referencia a)
              ┌──────────▼──────────┐
              │       MASCOTAS      │
              └─────────────────────┘
```

---

## Lo que pertenece al negocio vs. a los agentes vs. a los canales

### Pertenece al negocio (el OS es el dueño)

- La identidad de cada cliente y mascota
- El historial de visitas y la relación con el negocio
- Las citas: quién, cuándo, para qué, a qué precio
- Los servicios prestados y sus precios
- Los registros financieros: cobros, gastos, cierres
- Las comisiones y liquidaciones del staff
- La historia clínica (si el módulo está activo)
- Las reglas de automatización configuradas
- El registro de decisiones de los empleados digitales

### Pertenece a los empleados digitales (el agente lo genera, el OS lo guarda)

- Las tareas que está ejecutando un agente
- Las decisiones tomadas y su razonamiento
- Las escalaciones generadas

### Pertenece únicamente al canal (no es dato del negocio)

- El session ID de una conversación de WhatsApp
- El estado de entrega de un mensaje (leído, enviado, fallido)
- El formato específico de un mensaje (texto enriquecido, botones, listas de WhatsApp)
- Las restricciones de formato de cada canal
- Los tokens de autenticación de cada API de canal

---

## Entidades que faltan en el sistema actual

Estas entidades son parte del modelo conceptual pero aún no existen como entidades del dominio en la plataforma:

**Dominio Operativo:**
- `AutomationRule` — Motor de reglas configurable
- `AgentTask` — Tarea del empleado digital como entidad
- `AgentDecision` — Auditoría de decisiones del agente
- `EscalationTicket` — Escalación como entidad del OS
- `Commission` — Comisión por servicio como entidad (hoy se calcula mentalmente)
- `DayClose` — Cierre del día como entidad generada automáticamente
- `InventoryItem` — Productos e insumos con existencias. Alcance funcional base aceptado e implementado localmente el 2026-10-02, Contexto 13; publicación y VPS pendientes.

**Dominio Clínico:**
- `ClinicalRecord` — Historia clínica como entidad raíz
- `Consultation` — Consulta veterinaria como entidad
- `Prescription` — Prescripción formal
- `ClinicalAlert` — Alerta activa sobre una mascota

---

## Autorización por establecimiento y operación del equipo (2026-10-01)

Reconciliación aprobada por el responsable del producto: el Establecimiento conserva su identidad como única unidad de aislamiento. Sus módulos activos usan el vocabulario cerrado Veterinaria (`veterinary`), Peluquería (`grooming`) y Pet shop (`retail`), en cualquiera de sus siete combinaciones no vacías. Desactivar un módulo conserva sus antecedentes y bloquea nuevas operaciones. Pet shop habilita la venta existente por descripción, cantidad y precio; no incorpora inventario ni una nueva entidad de catálogo.

Staff conserva cuatro perfiles de acceso: administrador, recepción y caja, veterinario y peluquero. Sus habilitaciones adicionales de acceso (`cash`, `appointment_price`) son distintas de las capacidades de servicio. Recepción cobra por defecto. Un administrador puede atender con la misma identidad. La autorización efectiva se verifica en el servidor contra el Staff y los módulos vigentes, dentro de su Tenant; los profesionales escriben sus atenciones y pueden tomar una sin asignar.

`Pet.operationalAlerts` contiene indicaciones de manejo compartidas con recepción y peluquería. No reinterpreta ni publica las notas clínicas existentes. Las nuevas operaciones de cobro y ajuste de precio conservan una instantánea de la identidad autenticada; no se atribuye autor a filas históricas sin evidencia. Los ítems de venta distinguen servicio, producto y legado, sin alterar la resolución única de precios ni las comisiones inmutables.

Diseño funcional, casos de uso, arquitectura, persistencia y esquema físico: [Perfiles y módulos](team-business-access.md).

### Vinculación de operadores a canales — ampliación funcional aceptada el 2026-10-15

El propietario con su acceso administrativo real y el personal con cuenta propia pueden vincular una dirección de canal verificada y revocable dentro de un Establecimiento. La vinculación demuestra control desde el dashboard y el teléfono; `Staff.phone`, el nombre de perfil o una sesión de cliente no prueban autorización. No añade permisos, no convierte al propietario global en Staff ni le concede una vista de varios Tenant por WhatsApp. Un número no representa ambiguamente dos operadores en el mismo Tenant y canal receptor.

El vínculo habilita acceso interno solo mientras la identidad y sus permisos siguen vigentes; desactivar la cuenta o revocarlo bloquea también respuestas privadas pendientes. La identidad autenticada original conserva la propiedad de solicitudes y recibos entre canales. Equipo aporta la identidad del personal; la autoridad administrativa actual aporta la del propietario. Su ubicación técnica y persistencia no se eligen con esta definición conceptual.

**Estado:** extensión aprobada en las cinco etapas: [definición](operational-employees-whatsapp-functional-definition.md), [casos de uso](operational-employees-whatsapp-use-cases.md), [arquitectura](operational-employees-whatsapp-technical-design.md), [persistencia](operational-employees-whatsapp-persistence-model.md) y [esquema físico](operational-employees-whatsapp-physical-schema.md), con [ADR 022 aceptado](../decisions/022-empleados-operativos-canal-whatsapp.md). Implementada en 2.48.0 y [publicada el 16 de octubre con el canal privado deshabilitado](../history/RELEASE_2_48_0_VPS_20261016.md); [validación local](../history/ENTREGABLE_EMPLEADOS_OPERATIVOS_WHATSAPP_COMPLETION_REPORT.md). La publicación de infraestructura no equivale a habilitar vínculos ni a certificar Meta.

### Evolución explícita del alcance de Pet shop (2026-10-02)

La exclusión de inventario en la reconciliación del 2026-10-01 describe el alcance aprobado entonces. El responsable del producto aprobó posteriormente las cinco etapas de diseño de Inventario; el ADR 015 promueve esa capacidad diferida con evidencia de la nueva necesidad. El Contexto 13 está implementado y verificado localmente en la versión 2.42.0. Pet shop habilita la venta del catálogo; Veterinaria y Peluquería habilitan el uso de insumos con permiso independiente `inventory_consume`. Las migraciones y publicación están certificadas en [release 2.42.0](../history/RELEASE_2_42_0_VPS_20261005.md), con ajustes posteriores en [2.43.0](../history/RELEASE_2_43_0_VPS_20261005.md). El estado actual se reconcilió el 2026-10-07; los informes de implementación conservan su fecha histórica. Evidencia: [informe de implementación](../history/ENTREGABLE_INVENTARIO_COMPLETION_REPORT.md).

## Versiones y Mantenimiento

### Recepción de peluquería cada 20 minutos — 2026-10-19

**Precisión posterior de la jornada manual (mismo día):** el operador autenticado del dashboard puede elegir cualquier turno libre de hoy/futuro dentro del horario del área o, si falta configuración válida del área, del horario habitual. Las horas pasadas de hoy se registran como llegada ya ocurrida y no como una ausencia pendiente; no se admiten días anteriores. La secuencia de huecos y anticipación de 30 minutos se conservan para las reservas autónomas. La agenda manual mantiene ocupación, cierres/excepciones y disponibilidad del profesional. [ADR 027](../decisions/027-agenda-manual-sin-anticipacion-ni-secuencia.md).

Por solicitud explícita del responsable del producto, la agenda de peluquería recibe reservas cada 20 minutos desde la apertura configurada. Es la cadencia de recepción del establecimiento y del peluquero, independiente de la duración completa del baño/corte y sin modificar la duración de catálogo. Se mantiene el orden consecutivo de huecos futuros, la anticipación de 30 minutos y las restricciones de horario, ausencias, cierres y Tenant. Veterinaria conserva sus reglas. [ADR 026](../decisions/026-recepcion-peluqueria-cada-20-minutos.md) y [diseño](grooming-twenty-minute-slots-20261019.md). Esta decisión posterior sustituye únicamente la capacidad temporal anterior de peluquería.

### Precisión operativa de peluquería — 2026-10-10 (histórica)

La secuencia se aplica a turnos que todavía pueden reservarse. Un hueco pasado o dentro del margen de anticipación de 30 minutos no obliga a ocuparlo para ofrecer los turnos restantes del día. Los huecos futuros conservan el orden consecutivo; la capacidad, duración, cierres y festivos no cambian. El responsable del producto aprobó esta precisión con la auditoría del asistente y el [ADR 019](../decisions/019-asistente-contexto-y-operaciones-seguras.md).

Este documento es la fuente oficial de verdad sobre el modelo conceptual del negocio. Debe actualizarse antes de incorporar cualquier nueva entidad al sistema. Los cambios en este documento representan cambios en la arquitectura del producto, no solo en la implementación.

**Próxima revisión:** cuando se inicie la Fase 2 del Plan Maestro de Evolución.
