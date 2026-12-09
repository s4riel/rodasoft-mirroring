# HU-CFG-07 · Configuración › Datos › Respaldos (fase 3)

## Contexto
Las fases 1 y 2 de Configuración (HU-CFG-01…05) ya están en `develop` (MR !61 y !65). Esta historia agrega la pestaña **Datos** (`/settings/data`) con los respaldos. Criterio en `docs/backlog/settings.md`: lista de respaldos con fecha, tamaño y estado, el último respaldo exitoso destacado, enlace de descarga (`settings.backups.view`, descarga auditada).

`docs/deployment.md` §3.6 pide un `pg_dump` diario hacia un almacenamiento externo y una prueba de restauración cada mes (lo exige el contrato). Hoy no hay nada automatizado: solo los scripts de VPS `infra/scripts/backup-offsite.sh` y `restore.sh`.

Decisiones:
- **Base completa:** un respaldo es un `pg_dump` de toda la base, para recuperarse de un desastre. Rodalaser y Rodamentin comparten la base, así que el archivo trae los datos de las dos empresas. La lista la ven ambas; la descarga es solo para admin.
- **Bucket compatible con S3:** R2, Railway Buckets, AWS S3 o Backblaze, configurado con variables. En desarrollo se usa una carpeta local. Cloudinary no sirve para esto.

## Criterios → verificación
| Criterio | Prueba |
|---|---|
| Lista de respaldos con fecha, tamaño y estado | int spec `GET /settings/backups` + spec de la página ERP |
| El último respaldo exitoso queda destacado | spec ERP. Se marca "Atención" si tiene más de 26 h o si el último falló |
| Enlace de descarga | int spec: devuelve una URL firmada de 5 min; si el respaldo no es exitoso o venció, da `BACKUP_NOT_AVAILABLE` |
| Permiso `settings.backups.view` para ver la lista | int spec de permisos + spec del guard de pestañas |
| La descarga queda auditada | int spec sobre `audit_logs` (`settings.backup.download`) |
| Respaldo diario automático | spec del worker: se programa el cron y una ejecución escribe la fila `SUCCEEDED` con tamaño y sha256 |
| "Respaldar ahora" | int spec (outbox `settings.backup-run`) + `BACKUP_RUNNING` si ya hay uno en curso |
| Retención | spec del worker: los respaldos con más de N días pasan a `EXPIRED` y se borra su archivo, pero siempre quedan los últimos 7 exitosos |

## Modelo
Migración `20261209120000_backups` (después de `20261208130000_mail_settings`):
- Enums `BackupStatus { RUNNING, SUCCEEDED, FAILED, EXPIRED }` y `BackupTrigger { SCHEDULED, MANUAL }`.
- Modelo `Backup`, tabla `backups`. Columnas en snake_case con `@map`:
  - `id`, `status`, `trigger`, `startedAt`, `finishedAt?`
  - `sizeBytes BigInt?`, `storageKey?`, `sha256?`, `error?`
  - `requestedById?` y `requestedByCompanyId?` (quién lo pidió, en los manuales)
  - Índice en `(status, startedAt)`.
- **No es tenant.** Es una tabla de plataforma, porque el respaldo cubre a las dos empresas. No va en `TENANT_MODELS` y se consulta con `prisma` directo, con un comentario que explique la excepción a la regla de `prisma.tenant`.

## Dominio (`libs/domain`)
- Permisos en `permissions.ts` y `DEFAULT_ROLES`:
  - `settings.backups.view` ("Ver respaldos") para admin y management.
  - `settings.backups.manage` ("Descargar y ejecutar respaldos") solo para admin, porque el archivo trae los datos de las dos empresas.
- Contratos en `settings-contracts.ts`:
  - `BackupView`: id, estado, origen, fechas, tamaño (`sizeBytes` como número), error y quién lo pidió. `storageKey` nunca sale de la API.
  - `BackupsSummary`: `{ lastSucceeded, health, running, items }`.
- Funciones puras en `backups.ts`:
  - `backupHealth(lastSucceeded, lastFinished, now)`: `OK`, `ATTENTION` (más de 26 h, o el último terminado falló) o `NONE`.
  - `backupsToExpire(rows, now, retentionDays, keepMin = 7)`.

## API (`apps/api/src/modules/settings/backups/`)
| Endpoint | Permiso | Qué hace |
|---|---|---|
| `GET /settings/backups` | `view` | Últimos 60 respaldos y el resumen |
| `POST /settings/backups/run` | `manage` | Crea la fila `RUNNING` (`MANUAL`) y publica `settings.backup-run` con `OutboxService.publish(…, { tx })`. Responde 202. Da `BACKUP_RUNNING` si ya hay uno en curso de menos de 2 h. Auditado como `settings.backup.run` |
| `GET /settings/backups/:id/download` | `manage` | Devuelve `{ url, expiresAt }`, una URL firmada S3 de 5 min. Con el driver local, la API transmite el archivo. Auditado como `settings.backup.download` |

- `backup-storage.ts`: `presign()` y `stream()`, con driver S3 o local (`BACKUP_STORAGE=s3|local`, `BACKUP_LOCAL_DIR`, `BACKUP_S3_ENDPOINT|REGION|BUCKET|ACCESS_KEY_ID|SECRET_ACCESS_KEY`).
- Errores nuevos en `settings.errors.ts`, traducidos en `apps/erp/src/app/core/api-error.ts`: `BACKUP_RUNNING`, `BACKUP_NOT_AVAILABLE`, `BACKUP_STORAGE_NOT_CONFIGURED`.
- La unión `OutboxType` suma `settings.backup-run`.
- `OverviewService` suma una fila "Respaldos", con link a `/settings/data`:
  - Completo: respaldo exitoso de menos de 26 h.
  - Atención: falló o está viejo.
  - Pendiente: todavía no hay ninguno.

## Worker (`apps/worker/src/backups/`)
- `backup.processor.ts`, en una cola `backups` con concurrencia 1:
  - Programa el respaldo con `upsertJobScheduler` usando `BACKUP_CRON` (por defecto `0 3 * * *`, zona `America/La_Paz`). Si `BACKUP_ENABLED=false`, no programa nada.
  - Atiende el job manual que llega por el outbox (ruta en `OUTBOX_ROUTES`), sin reintentos.
- `backup-runner.ts`:
  - Lanza `pg_dump --format=custom --no-owner --no-privileges`. El comando sale de `BACKUP_PG_DUMP_CMD` (por defecto `pg_dump`) y la URL de `BACKUP_DATABASE_URL` (por defecto `DATABASE_URL`).
  - Antes, quita de la URL los parámetros propios de Prisma (`schema`, `connection_limit`, `pool_timeout`, `pgbouncer`…), porque `pg_dump` no los acepta.
  - Pasa la salida por un hash sha256 y la sube con multipart (`@aws-sdk/lib-storage`) a `backups/rodasoft-YYYYMMDD-HHmm.dump`, sin pasar por memoria ni disco.
  - Al terminar escribe `SUCCEEDED` con tamaño y sha256. Si `pg_dump` sale con código distinto de 0 o el storage falla, escribe `FAILED` con el mensaje (stderr recortado, sin la URL ni la contraseña) y borra la subida a medias.
  - Para un job programado crea su propia fila; para uno manual usa la que creó la API.
- Retención después de cada respaldo exitoso: `BACKUP_RETENTION_DAYS` (30 por defecto) usando `backupsToExpire`. Se borra el archivo y la fila queda como `EXPIRED`.
- Al arrancar, marca como `FAILED` los respaldos que quedaron en `RUNNING` hace más de 2 h, con el error "Interrumpido".
- Si falla, opcionalmente avisa por correo a `BACKUP_ALERT_EMAIL`, por la cola de mail con `companyId: null` (transporte del sistema).
- Dependencias nuevas: `@aws-sdk/client-s3` y `@aws-sdk/lib-storage` (worker), `@aws-sdk/s3-request-presigner` (API).

## Infraestructura
- `infra/docker/Dockerfile`: el target `worker` instala `postgresql-client-17` desde el repositorio apt de PGDG. Un `pg_dump` 17 puede respaldar un servidor 16 o 17.
- `infra/env.railway-worker.example` y `infra/env.railway-api.example` suman las variables `BACKUP_*`. La API solo necesita las de storage.
- `docs/deployment.md` §3.6 pasa a ser un runbook:
  - cómo crear el bucket (R2 recomendado: Railway Buckets queda en el mismo proveedor que la base, así que no es externo)
  - cómo restaurar con `pg_restore` en una base nueva
  - la prueba mensual de restauración que pide el contrato
  - en Windows, el wrapper `BACKUP_PG_DUMP_CMD` con `docker compose exec -T postgres pg_dump`

## ERP: pestaña "Datos" (`apps/erp/src/app/features/settings/data/`)
- La pestaña aparece con `settings.backups.view`, después de "Integraciones". Se registra en `settings-tabs.ts` y `settings.routes.ts`. HU-CFG-06 agregará después su sección de importación en esta misma página.
- `data.page.*`, sección "Respaldos":
  - **Tarjeta destacada del último respaldo exitoso:** fecha, hace cuánto, tamaño y estado (`rs-status-pill`, `rs-data-field`). Si hay atención, muestra un `rs-note` con el motivo.
  - **Botón "Respaldar ahora":** solo con `manage`. Mientras hay uno en curso, la página consulta cada 3 s, hasta 15 min.
  - **Tabla:** fecha, origen (Automático o Manual), tamaño, estado y la acción "Descargar" (solo con `manage` y en los exitosos). Usa `rs-doc-table`, más `rs-skeleton` al cargar y `rs-empty-state` si está vacía.
- `backup-download.dialog.*` (`rs-modal`): avisa que el archivo contiene toda la base de las dos empresas, que es confidencial y que la descarga queda registrada.
- **Ningún componente nuevo en `libs/ui`.** Solo tokens.

## Pruebas
- **Unitarias:**
  - `backupHealth` y `backupsToExpire`
  - el runner con un `pg_dump` falso: éxito, código de salida distinto de 0 y storage que falla
  - limpieza de la URL de la base
  - el processor: cron, recuperación de `RUNNING`, retención y aviso por correo
  - página, modal y guard ERP (patrón `settings.testing.ts`)
- **Integración** (`TEST_DB_NAME=rodasoft_test_cfg7`):
  - lista, `run` con outbox y `BACKUP_RUNNING`
  - descarga con auditoría, con el driver local
  - permisos (`view` no puede descargar ni ejecutar)
  - fila del Resumen
- **E2E** (`apps/erp-e2e/src/settings-backups.spec.ts`): el admin pulsa "Respaldar ahora" y espera el estado Exitoso; descarga con el driver local y queda en la auditoría. Hace falta `pg_dump` local; si no lo hay, el spec se salta con un mensaje claro.

## Decisiones por defecto (configurables por variables)
- Hora `03:00` La Paz, retención 30 días, mínimo 7 respaldos guardados.
- Respaldo de toda la plataforma, no por empresa. Por eso las variables son globales y no van en los parámetros de cada empresa.

## Riesgos
- **Versión de Postgres en Railway:** `pg_dump` debe ser de la misma versión o más nuevo que el servidor. Con la 17 queda cubierto; si Railway pasa a la 18, hay que subir el cliente.
- **Base grande:** la subida va por streaming. El tiempo de respaldo crece con la base; con el volumen actual no es un problema.
- **Datos sensibles:** la descarga incluye los hashes de contraseñas (los secretos ya van cifrados con `SECRETS_KEY`). Por eso es solo para admin, con aviso y auditoría.
- **Ramas en paralelo:** `feat/hu-con-03-14-15` tiene un worktree activo y puede tocar `permissions.ts`, `schema.prisma`, `OutboxType` y las migraciones. Hay que revisar la fecha de la migración al fusionar.
- **Base de la rama:** cortar de `origin/develop` después de `git fetch`.
- **Después de desplegar:** correr otra vez `sync-permissions` (dos permisos nuevos) y cargar las variables `BACKUP_*` en la API y el worker.

## Archivos que se esperan cambiar
- `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/20261209120000_backups/`
- `apps/api/src/modules/settings/{backups/*, settings.module.ts, settings.errors.ts, overview/overview.service.ts}`, `apps/api/src/common/outbox/outbox.service.ts`, `apps/api/src/config/env.ts`
- `apps/worker/src/{backups/*, common/queues.ts, config/env.ts, worker.module.ts}`
- `libs/domain/src/lib/{permissions.ts, settings-contracts.ts, backups.ts}`, `libs/domain/src/index.ts`
- `apps/erp/src/app/features/settings/{settings-tabs.ts, settings.routes.ts, settings-api.service.ts, data/*}`, `apps/erp/src/app/core/api-error.ts`
- `apps/erp-e2e/src/settings-backups.spec.ts`
- `infra/docker/Dockerfile`, `infra/env.railway-api.example`, `infra/env.railway-worker.example`
- `docs/deployment.md`, `docs/backlog/settings.md`, `package.json`, `pnpm-lock.yaml`

## Verificación final
`pnpm nx affected -t lint typecheck test` y las pruebas de integración (`node tools/test-db/run.mjs api|worker`) sin errores. Después, la revisión manual con `/run` (driver local, `pg_dump` local o wrapper de Docker), y los agentes `reviewer` y `ui-checker` sobre el diff.
