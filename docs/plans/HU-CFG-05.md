# HU-CFG-05 · Configuración › Integraciones (fase 2)

## Contexto
La fase 1 de Configuración (HU-CFG-01…04) ya está fusionada en `develop` (MR !61), y `db:sync-permissions` está en !62. Esta historia agrega la pestaña **Integraciones** (`/settings/integrations`), con tarjetas de estado para SIAT, Correo, WhatsApp y Pasarela de pago. Criterio en `docs/backlog/settings.md`: credenciales cifradas con `SecretsService` que la API nunca devuelve.

Hoy el correo sale por un único SMTP global, configurado en las variables `SMTP_URL` y `MAIL_FROM` del worker (`apps/worker/src/processors/mail.processor.ts:23`). Railway puede bloquear el SMTP saliente (`docs/deployment.md` §2.9). Además, nada informa si un correo llegó a enviarse.

Decisiones:
- **Correo por empresa,** por SMTP o por API HTTP (Resend). Las credenciales van cifradas. Sin configuración guardada, se siguen usando las variables actuales como respaldo.
- **WhatsApp y pasarela de pago:** tarjetas de solo lectura, "Pendiente de proveedor". Sin formulario de credenciales. QR y tarjeta siguen con confirmación manual (decisiones #6 y #8).

## Criterios → verificación
| Criterio | Prueba |
|---|---|
| Tarjeta SIAT: ambiente, vencimiento de firma, conexión, enlace a Configuración fiscal | spec del servicio `integrations` (resumen) + spec de la página ERP |
| Correo: guardar proveedor (SMTP/Resend), remitente y credenciales cifradas | int spec: guardar, leer la fila cifrada, la respuesta no trae secretos |
| La API nunca devuelve credenciales | int spec: el GET solo trae `passwordPresent`/`apiKeyPresent`. El campo secreto vacío conserva el valor guardado |
| "Enviar correo de prueba" muestra éxito o error | int spec (outbox `settings.mail-test`) + spec del worker que escribe `lastTest*` + spec ERP (sondeo del resultado) |
| Los correos de la empresa salen con su configuración y, sin ella, con las variables | spec del worker: resolución del transporte por `companyId`, respaldo para `companyId: null` |
| WhatsApp y Pasarela: "Pendiente de proveedor" | spec de la página ERP |
| Pestaña y endpoints con `settings.integrations.manage` | spec del guard de pestañas + spec de permisos de la API |
| Cada cambio queda auditado sin valores secretos | int spec sobre `audit_logs` |

## Modelo
Migración `20261208130000_mail_settings` (fechada después de `20261207120000_numbering_per_branch`):
- Enum `MailProvider { SMTP, RESEND }`.
- Modelo `MailSettings`, tabla `mail_settings`, PK `company_id`, registrado en `TENANT_MODELS`. Campos:
  - `enabled`, `provider`, `fromName`, `fromEmail`, `replyTo?`
  - SMTP: `smtpHost?`, `smtpPort?`, `smtpSecure`, `smtpUser?`, `smtpPasswordEncrypted?`
  - Resend: `apiKeyEncrypted?`
  - Prueba: `lastTestAt?`, `lastTestStatus?` (`OK|FAILED`), `lastTestError?`, `lastTestTo?`
  - Último envío real: `lastDeliveryAt?`, `lastDeliveryStatus?`, `lastDeliveryError?`
  - `updatedById`, `updatedAt`

## Dominio (`libs/domain`)
- Contratos en `settings-contracts.ts`:
  - `IntegrationsSummary` con `siat` (subconjunto de `FiscalSettingsSummary`), `mail: MailSettingsView` (sin secretos), `whatsapp` y `paymentGateway` (`{ status: 'PENDING_PROVIDER' }`).
  - `SaveMailSettings` y `MailTestResult`.
- `validateMailSettings()` (función pura): correo del remitente, puerto 1–65535, y datos obligatorios según el proveedor.
- Permiso `settings.integrations.manage` ("Gestionar integraciones") en `permissions.ts`, para admin y management en `DEFAULT_ROLES`.

## API (`apps/api/src/modules/settings/integrations/`)
Todos los endpoints usan `@RequirePermissions('settings.integrations.manage')`:
- `GET /settings/integrations`: el resumen. La parte SIAT se arma con `FiscalSettingsService.summary()`, sin duplicar lógica.
- `PUT /settings/integrations/mail`: guarda la configuración.
  - Los campos secretos vacíos o ausentes conservan el valor guardado. Los nuevos se cifran con `SecretsService.encrypt`.
  - Errores: `MAIL_CONFIG_INVALID`.
  - Auditoría `settings.mail.update` con metadatos, nunca valores.
- `POST /settings/integrations/mail/disable`: vuelve a la configuración del sistema (las variables). Auditado.
- `POST /settings/integrations/mail/test { to }`:
  - Publica `settings.mail-test` con `OutboxService.publish(…, { tx, companyId })`, marca `lastTestStatus = null` (pendiente) y responde 202.
  - Errores: `MAIL_TEST_PENDING` si ya hay una prueba en curso (menos de 60 s), `MAIL_NOT_CONFIGURED`.
- Errores nuevos en `settings.errors.ts`, traducidos en `apps/erp/src/app/core/api-error.ts`.
- `OverviewService`: nueva fila "Correo":
  - Completo: configurado y última prueba OK.
  - Atención: último envío o prueba FAILED.
  - Pendiente: solo usa las variables del sistema.

## Worker (`apps/worker`)
- `mail-transport.resolver.ts`, el transporte según el `companyId` del job:
  - Lee `MailSettings` y descifra con `SECRETS_KEY`, reusando el formato `v1` del helper `common/sealed.ts` de la fase 1.
  - Arma nodemailer (SMTP) o un cliente Resend por `fetch` (sin SDK).
  - Guarda un caché por empresa que se invalida con `updatedAt`.
  - Sin fila, deshabilitada o `companyId: null` (restablecer contraseña): usa el transporte de las variables y `MAIL_FROM`.
- `mail.processor.ts`:
  - El `from`, el `replyTo` y el transporte salen del resolver.
  - Después de cada envío escribe `lastDelivery*`; si falla, también relanza el error para que BullMQ reintente.
  - Maneja el job nuevo `settings.mail-test`: envía y escribe `lastTest*`, sin reintentos (`attempts: 1`).
- Ruta en `OUTBOX_ROUTES`, más el tipo en la unión `OutboxType` de la API.

## ERP (`apps/erp/src/app/features/settings/integrations/`)
- Pestaña "Integraciones" en `settings-tabs.ts` y `settings.routes.ts`, con el permiso nuevo.
- `integrations.page.*`: grilla de 4 tarjetas, maquetada en la app con tokens y estos componentes de `libs/ui`:
  - `rs-status-pill`, `rs-data-field`, `rs-badge`, `rs-note`, `a[rsLink]`, `button[rsButton]`
  - `rs-skeleton` y `rs-empty-state` para carga y vacío
- Contenido de cada tarjeta:
  - **SIAT:** ambiente, firma (salud y vencimiento) y conexión, con enlace a `/invoicing/settings`.
  - **Correo:** proveedor, remitente, última prueba y último envío. Botones "Configurar" y "Enviar correo de prueba".
  - **WhatsApp:** "Pendiente de proveedor". Hoy los chats se abren con enlaces `wa.me`.
  - **Pasarela de pago:** "Pendiente de proveedor". QR y tarjeta se confirman a mano en caja.
- `mail-settings.dialog.*` (`rs-modal`):
  - Proveedor con `rs-radio-card-group` (SMTP / Resend).
  - Campos con `rs-field` + `input[rsInput]`, `rs-switch` para TLS.
  - Los secretos muestran "Guardada · dejar vacío para conservar".
- `mail-test.dialog.*`:
  - Destinatario (por defecto, el correo del usuario).
  - Tras enviar, consulta el resumen cada 2 s, hasta 30 s, y muestra el éxito o el error.
- **Ningún componente nuevo en `libs/ui`.**

## Pruebas
- Unitarias:
  - `validateMailSettings`
  - resolver del worker (por empresa, respaldo y caché)
  - `mail.processor` (escribe `lastDelivery*`/`lastTest*`; la prueba no reintenta)
  - guard de pestañas
  - página y diálogos ERP (patrón `settings.testing.ts`)
- Integración (`pnpm test:int`, con su propia base `TEST_DB_NAME=rodasoft_test_cfg5`):
  - guardar, conservar el secreto y no exponerlo
  - prueba pendiente y `MAIL_TEST_PENDING`
  - permisos
  - auditoría sin secretos
  - fila de Resumen
- Manual con `/run` y Mailpit (`smtp://localhost:1025`):
  - configurar SMTP apuntando a Mailpit y enviar una prueba: llega y la tarjeta muestra OK
  - con un puerto incorrecto: FAILED con el mensaje
  - deshabilitar: vuelve a las variables

## Decisiones abiertas usadas con valor por defecto
- Proveedor HTTP: **Resend**. Brevo queda para después; el resolver lo permite con un caso más.
- Respaldo: las variables actuales. Restablecer la contraseña siempre usa el respaldo, porque no tiene empresa.
- WhatsApp y pasarela: sin integración hasta que el cliente elija proveedor (decisiones #6, #8 y #64).

## Riesgos
- **Resend:** exige verificar el dominio del remitente (DNS del cliente). Hasta entonces solo envía desde su dominio de pruebas.
- **Base de la rama:** el `develop` local está desactualizado; la sesión de build tiene que cortar de `origin/develop` después de `git fetch`.
- **Archivos compartidos:** la rama `feat/hu-con-03-14-15`, que tiene un worktree activo, puede tocar `permissions.ts`, `schema.prisma`, `OutboxType` y las migraciones. Revisar las fechas de migración al fusionar.
- **Escritura extra:** `lastDelivery*` agrega una escritura por correo enviado. Es aceptable para este volumen.
- **Después de desplegar:** `pnpm db:sync-permissions` para el permiso nuevo. El worker ya tiene `SECRETS_KEY` desde la fase 1.

## Archivos que se esperan cambiar
- `apps/api/prisma/schema.prisma`, `migrations/20261208130000_mail_settings/`
- `apps/api/src/common/prisma/tenant.extension.ts` (`TENANT_MODELS`), `apps/api/src/common/outbox/outbox.service.ts`
- `apps/api/src/modules/settings/integrations/*`, `settings.module.ts`, `settings.errors.ts`, `overview/overview.service.ts`
- `apps/worker/src/processors/mail.processor.ts`, `apps/worker/src/mail/mail-transport.resolver.ts`, `apps/worker/src/common/queues.ts`
- `libs/domain/src/lib/permissions.ts`, `settings-contracts.ts`, `mail-settings.ts`
- `apps/erp/src/app/features/settings/{settings-tabs.ts,settings.routes.ts,settings-api.service.ts,integrations/*}`, `apps/erp/src/app/core/api-error.ts`
- `docs/backlog/settings.md` (estado), `docs/deployment.md` (correo por empresa, Resend)

## Verificación final
`pnpm nx affected -t lint typecheck test` y `pnpm test:int` (api y worker) sin errores. Después, la revisión manual con Mailpit, y los agentes `reviewer` y `ui-checker` sobre el diff.

## Después de aprobar
1. Guardar este plan en `D:\Rodalaser\coding\rodasoft\docs\plans\HU-CFG-05.md`, sin commitear.
2. Construir con `/story-build HU-CFG-05` en una sesión aparte, en un worktree cortado de `origin/develop`, con Sonnet 5.5 en modo automático. La sesión copia el plan a su worktree.
