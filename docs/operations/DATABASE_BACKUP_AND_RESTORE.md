# Backup y restauración de PostgreSQL

- **Versión inicial:** `2.39.8`
- **Frecuencia VPS vigente desde el 26/10:** cada 30 minutos, minutos 00 y 30 UTC, sin demora aleatoria; ejecución persistente si se omitió una ventana
- **Retención:** 14 días
- **Ubicación:** `/var/backups/mateos-pet-ai` en la VPS y copia cifrada en el
  prefijo `postgres/` del bucket privado de R2 `huella-nex-backups`.
- **Cifrado:** `age`, usando la clave pública SSH del operador

Para recuperar la base sin acceder a producción, seguir el
[procedimiento de restauración desde R2](#restauración-aislada-desde-r2).

## Antecedente de la copia en el equipo local

**Decisión final del operador — 28/10/2026, 14:31 Colombia:** retirar la tarea
local `MateosPetAI-OffsiteBackup`, que correspondía a una prueba. Se comprobó
su identidad, se guardó la configuración recuperable en
`.cache/offsite-task-retired-20261028.xml` y se eliminó del Programador de tareas.
La comprobación posterior confirmó su ausencia y la conservación de las 112
carpetas de respaldo descargadas. No se borraron datos ni claves.

El timer de la VPS permanece activo cada 30 minutos; su ejecución de las 14:30
terminó con `Result=success` y estado 0. No se conectó Google Drive ni otro
destino externo nuevo. Las copias locales dejan de actualizarse automáticamente.
En ese corte dejó de actualizarse la copia externa del equipo del operador.
Posteriormente se comprobó el envío automático independiente a R2 en el
[ensayo del 11/11](R2_INDEPENDENT_RECOVERY_DRILL_20261111.md).
La aplicación y la generación de respaldos en la VPS funcionan sin el equipo
del centro. Ver
[separación del producto y su infraestructura](../ALCANCE_DEL_PRODUCTO.md).

## Garantías operativas

- La clave privada no se copia a la VPS. Permanece en el equipo del operador.
- La copia sin cifrar solo existe en un directorio temporal privado durante el proceso y se elimina incluso si el proceso falla.
- La credencial de PostgreSQL se entrega a `pg_dump` mediante un archivo temporal con permisos `600`; no aparece en los argumentos del proceso ni en los logs.
- Cada respaldo incluye una suma SHA-256 y se valida con `pg_restore --list` antes de considerarse completo.
- La publicación del conjunto es atómica: un directorio incompleto nunca adopta el nombre definitivo.
- La restauración de ensayo usa un contenedor PostgreSQL desechable y no conoce la URL de producción.
- El timer conserva los últimos 14 días y elimina solamente directorios con el patrón exacto de este sistema.

## Ensayo del 26 de octubre de 2026

El responsable pidió cerrar el ítem 3 y continuar el 5. Aceptó como objetivos
de recuperación **RPO de una hora** (pérdida máxima de registros) y **RTO de
una hora** (tiempo de recuperación del servicio). Son objetivos operativos;
el tiempo de restauración de PostgreSQL por sí solo no certifica el RTO completo.

Evidencia del ensayo local, terminado a las 16:48 Colombia:

- Conjunto externo existente `mateos-pet-ai-20261026T081917Z`, generado a las
  03:19 Colombia y copiado por la tarea automática. Última tarea diaria: 03:35,
  resultado `0`. Archivo cifrado de 537.131 bytes, SHA-256 correcto.
- Descifrado por tubería con la identidad SSH local; clave no copiada a la VPS,
  sin archivo de dump descifrado en el equipo. Restauración PostgreSQL 18/
  pgvector en un contenedor local sin red ni puertos, limitado a 1 CPU/1 GiB.
- **73 tablas**, incluidos los 72 modelos del esquema actual y el historial
  Prisma. **66 migraciones**, todas terminadas y ninguna revertida.
- **Cero índices inválidos y cero FKs/checks sin validar.** Restauración con
  `--exit-on-error`, conservando datos y restricciones del respaldo.
- Lectura de la copia: 261 usuarios, 311 mascotas, 29 citas, 44 transacciones,
  101 artículos, 41 comisiones, seis cierres, tres bases de caja, 26 productos,
  26 lotes, 56 movimientos y dos credenciales. Huellas de tablas financieras,
  inventario y estado de credenciales conservadas en evidencia privada.
- Tiempo técnico medido: **15,24 segundos**, incluyendo arranque, descifrado,
  restauración y consultas. No incluye diagnóstico de incidente, descarga,
  preparación de un servidor nuevo ni validación funcional del equipo.
- Contenedor y volumen anónimo eliminados al terminar. Producción y observador
  de estabilidad continuaron activos; WhatsApp siguió pausado. No se crearon
  pagos, mensajes ni movimientos de inventario.

El primer intento restauró el esquema, pero el verificador usó por error el
nombre de tabla `Contact` en vez de `User`: falló la consulta de conteo y se
limpió el contenedor. Se corrigió el verificador y se repitió íntegramente el
ensayo con resultado correcto. No fue un fallo del respaldo.

Esta copia corresponde a la madrugada: **precede las rectificaciones de esta
tarde**. No se comparó con una base viva que sigue recibiendo escrituras, ni
se presenta como respaldo de esas modificaciones posteriores.

Nuevo respaldo completo VPS `mateos-pet-ai-20261026T214349Z`, terminado a las
16:43:51 Colombia, 540.767 bytes y SHA-256 correcto. Frecuencia VPS cambiada
a cada 30 minutos mediante un drop-in de systemd; configuración anterior
conservada en `/var/lib/mateos-pet-ai/backup-recovery-20261026`.

**Autorización posterior y ejecución — 17:21 Colombia:** el responsable
autorizó expresamente la copia cifrada inmediata y cada 15 minutos. La revisión
automática inicial había bloqueado esa exportación por faltar ese permiso;
se ejecutó después de recibirlo, sin usar una vía alternativa.

- Se conservó `MateosPetAI-OffsiteBackup`, sus acciones, destino, identidad
  y copias anteriores. Solo cambió su trigger a repetición `PT15M`.
  Configuración previa en `.cache/offsite-task-before-20261026.xml`, excluida
  de Git. El instalador permite un intervalo explícito, predeterminado de 15 minutos.
- Respaldo reciente `mateos-pet-ai-20261026T222020Z`, generado a las 17:20:20
  Colombia: 541.279 bytes, SHA-256 verificado, copiado a `backups/offsite/`.
- Tarea iniciada a las 17:20:59 y finalizada con `LastTaskResult=0`; próxima ejecución
  comprobada para las 17:35:59. El runner rechaza respaldos de más de una hora,
  en lugar de aceptar silenciosamente una copia antigua de hasta 36 horas.
- Restauración de esta copia terminada a las 17:21:19: **73 tablas, 72 modelos,
  66 migraciones aplicadas, cero restricciones/índices inválidos**.
  Tiempo técnico **13,19 segundos**. Misma imagen fijada por digest, sin red
  ni puertos; contenedor y volumen temporal eliminados.
- La copia reciente contiene 32 citas, 48 transacciones, 108 artículos,
  47 comisiones, seis cierres y cuatro bases. Inventario: 26 productos,
  26 lotes y 56 movimientos. Es una fotografía de su fecha; no se comparó con
  la base viva que sigue recibiendo escrituras. No sustituye ningún registro real.

**Pendiente al corte del 26/10:** practicar con Lina y medir la recuperación
de aplicación frente al objetivo de una hora. Se resolvió el 27/10 con el
[ensayo y cierre asistido](RECOVERY_APPLICATION_DRILL_20261027.md), dentro de
su alcance y límites expresos.
Las frecuencias nominales dejan hasta unos 45 minutos más el tiempo de
ejecución entre creación y copia externa. Esto depende de ejecuciones exitosas:
el computador debe estar encendido, conectado y con sesión abierta. Su
indisponibilidad o un respaldo atrasado deben tratarse como incumplimiento del
objetivo; no existe garantía de una hora si falla esa condición. Un ensayo
local de PostgreSQL de 13 segundos no certifica por sí solo todo el RTO.

## Práctica operativa del 27 de octubre

Andre confirmó la presencia de Lina para continuar el ítem 5. El equipo indicó
que Lina avisaría a Andre y seguiría anotando en el Excel habitual. Se explicó
que un cobro sin respuesta debe verificarse en el historial antes de repetirlo.
El equipo confirmó después que Lina encontró un cobro desde su cuenta, abrió
su comprobante y verificó importe y método de pago sin modificarlo. También
confirmó que Lina encontró la carpeta más reciente y sus tres archivos sin
editarlos ni compartirlos. Esta práctica no acredita por sí sola autonomía
para restaurar la aplicación ni el tiempo de recuperación integral.

A las 11:20 Colombia: respaldo externo `mateos-pet-ai-20261027T160019Z`
(11:00:19), 541.279 bytes y SHA-256 correcto; tarea con repetición `PT15M`,
última ejecución 11:06, resultado `0`. VPS con timer activo, respaldo terminado
11:00:20, salud 2.58.1 correcta y trabajador WhatsApp pausado.

El recorrido y su lista de comprobación están en la
[guía para Andre y Lina](CLINIC_RECOVERY_OPERATOR_GUIDE.md). La práctica verbal
se complementó después con el [ensayo de aplicación de las 11:38](RECOVERY_APPLICATION_DRILL_20261027.md),
incluyendo backend/frontend y medición desde el primer intento. No se restauró
sobre el destino productivo; producción continuó funcionando. Con ese alcance
se cierra el criterio original del ítem 5; sus límites y dependencias permanecen
documentados y no se certifica reconstruir una VPS perdida en una hora.

## Componentes

- `scripts/backup-database.sh`: genera y cifra el respaldo.
- `scripts/restore-database-drill.sh`: verifica integridad y restaura en una base temporal.
- `scripts/install-backup-service.sh`: instala configuración y timer.
- `scripts/copy-offsite-backup.cjs`: copia y verifica el conjunto cifrado en el equipo del operador; no descifra ni escribe en producción.
- `scripts/install-offsite-backup-task.ps1`: prepara o registra la copia periódica en Windows tras autorización del operador.
- `scripts/run-offsite-backup-task.ps1`: ejecuta la copia desde el Programador de tareas con rutas absolutas.
- `deploy/systemd/mateos-pet-ai-backup.{service,timer}`: respaldo VPS cada 30 minutos.

La imagen `postgres:18-alpine` proporciona la herramienta de copia. La
restauración exige una imagen compatible de PostgreSQL con pgvector, porque
el esquema contiene columnas vectoriales. Usar la imagen validada para la
publicación que se recupera. `age` se obtiene de su publicación oficial y se
verifica contra el SHA-256 publicado.

## Instalación en la VPS

La clave que se entrega al instalador es pública:

```bash
./scripts/install-backup-service.sh /tmp/mateos-backup-recipient.pub
```

La configuración usa la red privada `mateos-pet-ai_default` para conectar el
contenedor temporal de `pg_dump` con PostgreSQL. El timer ejecuta cada 30 minutos
sin depender de la cuota de Neon.

## Comprobación diaria

```bash
systemctl status mateos-pet-ai-backup.timer --no-pager
journalctl -u mateos-pet-ai-backup.service --since '2 days ago' --no-pager
find /var/backups/mateos-pet-ai -maxdepth 2 -type f -printf '%TY-%Tm-%Td %TH:%TM %p\n'
```

Un respaldo válido es un directorio `mateos-pet-ai-YYYYMMDDTHHMMSSZ` que contiene:

- `database.dump.age`
- `SHA256SUMS`
- `manifest.txt`

## Restauración aislada desde R2

Ejecutar en el Docker del equipo de recuperación. Esta prueba recupera
PostgreSQL en un contenedor temporal con red `none` y sin puertos publicados.
La descarga sale directamente de R2. El ensayo no necesita acceso a la VPS,
credenciales de la aplicación ni conexión a la base productiva.

### Preparar y verificar las entradas

1. Abrir el bucket privado `huella-nex-backups` con acceso de lectura. En
   `postgres/`, elegir el conjunto completo con el sello UTC más reciente.
   Registrar la hora de la copia y su antigüedad al iniciar la recuperación.
   Descargar al directorio temporal privado del equipo los tres objetos del
   **mismo** conjunto: `database.dump.age`, `SHA256SUMS` y `manifest.txt`.
   Comparar el sello, el tamaño y el SHA-256 del archivo cifrado con el
   manifiesto y ejecutar `sha256sum --strict -c SHA256SUMS` dentro del directorio.
2. Obtener de **Andrés** el registro completo versionado y de **Lina** la
   referencia vigente desde el medio privado separado que ella controla.
   Comparar `registerId`, revisión, emisión y vencimiento, comprobar que la
   revisión corresponda a la última aprobación y calcular el SHA-256 de los
   bytes exactos del registro con `sha256sum /ruta/privada/registro-vigente.json`.
   El resultado debe coincidir con la huella obtenida del medio de Lina. El
   registro debe estar completo, aprobado y vigente, con una ventana máxima
   de 24 horas. Una revisión vacía requiere confirmación expresa de Lina.
   Consultar el [procedimiento de custodia](SUPPRESSION_REGISTER_CUSTODY.md).
3. Tener Git Bash o Bash, `age`, Docker local y la identidad de descifrado
   correspondiente en el equipo de recuperación. Tener disponibles una
   imagen compatible de PostgreSQL con pgvector y una imagen backend local
   revisada con Node y `pg` para reaplicar el registro. Verificar el contexto
   de Docker antes de ejecutar el comando. En Windows, usar las rutas absolutas
   de Git Bash, como `/c/Users/usuario/...`.

### Ejecutar y verificar

En el ejemplo se usa la imagen de PostgreSQL 18.7 con pgvector 0.8.7 del
ensayo del 11/12. Sustituir las rutas, la huella y el conteo esperado por los
de la intervención. Introducir la huella desde la referencia independiente de
Lina. El SHA-256 de `SHA256SUMS` verifica el respaldo y corresponde a otro archivo.

```bash
export HUELLA_RESTORE_SUPPRESSION_JOURNAL='/ruta/privada/registro-vigente.json'
export HUELLA_RESTORE_SUPPRESSION_SHA256='<SHA-256 custodiado por Lina>'
export HUELLA_RESTORE_REPLAY_IMAGE='huella-nex-r2-drill-backend:local'
export MATEOS_BACKUP_PG_IMAGE='pgvector/pgvector@sha256:38681dc6eaf55308e2a4c6de392d131652dcfac70e1263e35cd9b5ea3fe39782'
export MATEOS_RESTORE_EXPECT_MIGRATIONS='79'
export MATEOS_RESTORE_REQUIRED_TABLES='Tenant,User,Pet,Appointment,Expense,DailyClose,Commission'

./scripts/restore-database-drill.sh \
  /ruta/absoluta/mateos-pet-ai-YYYYMMDDTHHMMSSZ \
  /ruta/privada/identidad-de-descifrado
```

El script verifica la suma del respaldo y descifra por tubería a
`pg_restore --exit-on-error`. Luego reaplica el registro y exige el recibo
`verified: true`. Comprobar que el recibo coincide con la revisión y la huella
vigentes y que el script termina con `restore drill passed`, las tablas
requeridas y todas las migraciones esperadas.

Para inspeccionar los datos antes de retirar el entorno, se puede conservar
temporalmente el contenedor de ensayo mediante
`MATEOS_RESTORE_KEEP_CONTAINER=true`. Verificar que sea el contenedor creado
para esta ejecución, con la etiqueta `com.mateos.operation=restore-drill`, red
`none` y sin puertos. Hacer consultas de solo lectura con `docker exec` a
`mateos_restore_drill` para comprobar índices válidos, restricciones validadas,
respuesta de pgvector y conteos agregados de las tablas operativas. Al terminar,
retirar ese contenedor por su ID exacto junto con su volumen anónimo y
comprobar que ambos desaparecieron. Si se usa el modo predeterminado, el
script se encarga de esa limpieza, también ante fallos. Retirar la copia
cifrada de trabajo y conservar únicamente el recibo y evidencia operativa
mínima, fuera de Git si contienen datos privados.

Si faltan objetos, la copia no coincide con el manifiesto, la referencia de
Lina falta o discrepa, el registro venció, existe una decisión sin resolver o
falla el ensayo, detener la recuperación. Revisar la copia o el registro con
sus custodios y repetir en otro contenedor temporal una vez resuelto.

### Resultado del ensayo del 11 de diciembre de 2026

- **Copia de origen.** `mateos-pet-ai-20261211T170005Z`, generada a las
  **12:00:05 p. m. de Colombia**. Era el conjunto completo más reciente al
  iniciar el ensayo. Se descargaron directamente de R2 los tres objetos y se
  verificó el SHA-256 del archivo cifrado de **785.244 bytes**.
- **Registro.** Revisión 1 de `huella-nex-mateos-pet`, con cero decisiones
  aplicables y cero casos pendientes según la revisión confirmada por Lina.
  Coincidió con la huella que Lina entregó desde su medio privado separado.
  El recibo del replay devolvió `verified: true`.
- **Integridad.** PostgreSQL **18.7** con pgvector **0.8.7** restauró **82
  tablas y 79 migraciones aplicadas**. Pasaron las comprobaciones de las siete
  tablas requeridas, con **cero índices inválidos y cero restricciones sin
  validar**. La prueba del operador de distancia vectorial devolvió el valor
  esperado.
- **Lectura de datos.** En la copia se contaron **207 citas, 342 mascotas,
  29 gastos, 261 comisiones y 27 cierres diarios**. Son conteos de esa copia.
- **Tiempo y alcance.** Alrededor de **10 segundos** desde la preparación
  local tras la descarga hasta confirmar los resultados. Se retiraron el
  contenedor, su volumen y los archivos temporales. El ensayo cubrió la
  recuperación de PostgreSQL en aislamiento. La reconstrucción de la VPS
  y la habilitación de la aplicación o de sus integraciones quedan fuera
  de esa medición.

## Comprobaciones de esquema opcionales

El ensayo admite `MATEOS_RESTORE_EXPECT_MIGRATIONS` (entero positivo) para exigir el historial completo aplicado, y `MATEOS_RESTORE_REQUIRED_TABLES` (nombres separados por comas, solo letras/dígitos/guion bajo, sin SQL) para exigir tablas y cero FKs/checks sin validar. Si falta un requisito el ensayo falla y limpia su contenedor temporal. Los valores se toman de la publicación que se pretende recuperar, no de una cifra histórica.

La [comprobación del 16 de octubre](OWN_CLINIC_BETA_APPLICATION_20261016.md#recuperación-actual-comprobada) exigió 52 migraciones y las 21 tablas nuevas de empleados/canal privado. No conectó la copia restaurada a workers, WhatsApp o servicios de la aplicación.

## Criterios de alerta

- no aparece un nuevo directorio después de dos ventanas diarias;
- falla la suma SHA-256;
- `pg_restore --list` no reconoce el archivo;
- el ensayo no restaura tablas o migraciones;
- el espacio libre de la VPS baja de 20 GB.

## Estado tras la migración a VPS

El primer respaldo de la nueva base debe ejecutarse manualmente al concluir el
cambio de proveedor y restaurarse en aislamiento antes de declarar cerrado el
paso 5. La copia permanece en la misma VPS; antes de una beta con usuarios
externos se requiere otra copia cifrada en un lugar independiente.

## Herramienta para copia fuera de la VPS (2026-10-09)

La descarga usa OpenSSH y la identidad local existente, verifica el
host y publica únicamente un conjunto íntegro en `backups/offsite/`, excluido
de Git. No elimina copias anteriores. La clave privada no forma parte del
conjunto descargado. Antes de transferir datos, confirmar el respaldo y destino.

Consultar comandos, límites y estado real en
[aplicación de la revisión](VIABILITY_IMPROVEMENT_EXECUTION_20261009.md).
**Comprobado el 9 de octubre:** copia cifrada independiente del conjunto
`mateos-pet-ai-20261009T081741Z`, integridad verificada y restauración local de
48 tablas y 46 migraciones, con eliminación del contenedor temporal y sus
volúmenes. No se alteró producción.

Histórico del 9/10: el operador autorizó y se activó `MateosPetAI-OffsiteBackup`, diaria a las
**03:35 de Colombia**, con `StartWhenAvailable` y sesión abierta. La prueba
desde el Programador terminó con `LastTaskResult=0`; próxima ejecución
10 de octubre a las 03:35. Copias existentes preservadas, carpeta excluida de Git.

```powershell
Get-ScheduledTaskInfo -TaskName MateosPetAI-OffsiteBackup |
  Select-Object LastRunTime, LastTaskResult, NextRunTime
```

Ese corte histórico del paso 5 comprobó copia independiente, frecuencia y restauración.
El seguimiento vigente y el nuevo objetivo de recuperación se describen en el
ensayo del 26/10 anterior; esta evidencia del 9/10 no cierra sus pendientes nuevos.
El operador debe vigilar las ejecuciones futuras y la fecha del conjunto: el
equipo necesita estar encendido, conectado y con sesión abierta. La tarea no
crea alta disponibilidad ni garantiza el respaldo externo mientras el equipo
está apagado. Un respaldo remoto con más de 36 horas produce fallo; investigar
el timer de la VPS y no borrar las copias anteriores.
