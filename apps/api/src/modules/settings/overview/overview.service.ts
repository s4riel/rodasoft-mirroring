import { Injectable } from '@nestjs/common';
import { ACCOUNT_MAPPING_ROLES, backupHealth, laPazToday, type OverviewItem, type OverviewResponse } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';

const DAY_MS = 86_400_000;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * The readiness checklist of "Resumen": one row per thing a company needs before it operates, each with its state, one line saying where
 * it stands and the screen that owns it. It reads counts and dates only, never secrets.
 */
@Injectable()
export class OverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
  ) {}

  async get(): Promise<OverviewResponse> {
    const items = await Promise.all([this.company(), this.branches(), this.users(), this.siat(), this.accounting(), this.exchangeRate(), this.numbering(), this.mail(), this.backups()]);
    return { items };
  }

  private async company(): Promise<OverviewItem> {
    const row = await this.prisma.company.findUniqueOrThrow({ where: { id: this.cls.get('companyId') ?? '' }, select: { legalName: true, nit: true, phone: true, email: true, address: true } });
    const missing = [!row.phone && 'teléfono', !row.email && 'correo', !row.address && 'dirección'].filter(Boolean) as string[];
    const base = { key: 'company', title: 'Datos de la empresa', link: '/settings/company', linkLabel: 'Ver empresa' };
    return missing.length === 0
      ? { ...base, status: 'COMPLETE', detail: `${row.legalName} · NIT ${row.nit}` }
      : { ...base, status: 'PENDING', detail: `Faltan: ${missing.join(', ')}.` };
  }

  private async branches(): Promise<OverviewItem> {
    const branches = await this.prisma.tenant.branch.findMany({ where: { status: 'ACTIVE' }, select: { name: true, warehouses: { where: { status: 'ACTIVE', isMain: true }, select: { id: true } } } });
    const withoutMain = branches.filter((b) => b.warehouses.length === 0);
    const base = { key: 'branches', title: 'Sucursales', link: '/settings/branches', linkLabel: 'Ver sucursales' };
    if (branches.length === 0) return { ...base, status: 'PENDING', detail: 'Todavía no hay ninguna sucursal activa.' };
    if (withoutMain.length > 0) {
      return { ...base, status: 'ATTENTION', detail: `${plural(withoutMain.length, 'sucursal no tiene', 'sucursales no tienen')} almacén principal.`, link: '/inventory/warehouses', linkLabel: 'Ir a almacenes' };
    }
    return { ...base, status: 'COMPLETE', detail: `${plural(branches.length, 'sucursal activa', 'sucursales activas')}, todas con almacén principal.` };
  }

  private async users(): Promise<OverviewItem> {
    const [active, requests] = await Promise.all([this.prisma.tenant.membership.count({ where: { status: 'ACTIVE' } }), this.prisma.tenant.membership.count({ where: { status: 'PENDING' } })]);
    const base = { key: 'users', title: 'Usuarios', link: '/settings/users', linkLabel: 'Ver usuarios' };
    const detail = `${plural(active, 'usuario activo', 'usuarios activos')}${requests ? ` · ${plural(requests, 'solicitud de acceso pendiente', 'solicitudes de acceso pendientes')}` : ''}.`;
    if (active === 0) return { ...base, status: 'ATTENTION', detail: 'No hay usuarios activos.' };
    return { ...base, status: requests > 0 ? 'ATTENTION' : 'COMPLETE', detail };
  }

  private async siat(): Promise<OverviewItem> {
    const row = await this.prisma.siatSettings.findUnique({ where: { companyId: this.cls.get('companyId') ?? '' }, select: { environment: true, signatureExpiresAt: true, tokenExpiresAt: true, connectionStatus: true } });
    const base = { key: 'siat', title: 'Facturación SIAT', link: '/invoicing/settings', linkLabel: 'Ir a configuración fiscal' };
    if (!row) return { ...base, status: 'PENDING', detail: 'La facturación SIAT todavía no está configurada.' };
    const warnDays = await this.settings.get('invoicing.signatureWarnDays');
    const soonest = [row.signatureExpiresAt, row.tokenExpiresAt].filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
    if (soonest && soonest.getTime() < Date.now() + warnDays * DAY_MS) {
      const expired = soonest.getTime() < Date.now();
      return { ...base, status: 'ATTENTION', detail: expired ? `La firma o el token venció el ${dayOf(soonest)}.` : `La firma o el token vence el ${dayOf(soonest)}.` };
    }
    if (row.environment !== 'PRODUCTION') return { ...base, status: 'PENDING', detail: 'Trabajas en el ambiente de pruebas del SIAT.' };
    return { ...base, status: 'COMPLETE', detail: 'En producción, con la firma vigente.' };
  }

  private async accounting(): Promise<OverviewItem> {
    const mapped = await this.prisma.tenant.accountMapping.findMany({ where: { accountId: { not: null } }, select: { role: true } });
    const done = new Set(mapped.map((row) => row.role));
    const missing = ACCOUNT_MAPPING_ROLES.filter((role) => !done.has(role.role)).length;
    const base = { key: 'accounting', title: 'Cuentas contables', link: '/accounting/settings', linkLabel: 'Ir a configuración contable' };
    return missing === 0
      ? { ...base, status: 'COMPLETE', detail: 'Todos los roles contables tienen su cuenta.' }
      : { ...base, status: 'PENDING', detail: `${plural(missing, 'rol contable sin cuenta', 'roles contables sin cuenta')}.` };
  }

  private async exchangeRate(): Promise<OverviewItem> {
    const today = laPazToday(new Date());
    const row = await this.prisma.tenant.exchangeRate.findFirst({ where: { currency: 'USD', date: { lte: new Date(`${today}T00:00:00.000Z`) } }, orderBy: { date: 'desc' } });
    const base = { key: 'exchange-rate', title: 'Tipo de cambio del día', link: '/settings/taxes', linkLabel: 'Ver impuestos y monedas' };
    if (!row) return { ...base, status: 'PENDING', detail: 'Aún no registras ningún tipo de cambio; se usa el de respaldo.' };
    const rate = row.rate.toFixed(4);
    return dayOf(row.date) === today
      ? { ...base, status: 'COMPLETE', detail: `Hoy: Bs ${rate} por USD.` }
      : { ...base, status: 'ATTENTION', detail: `El último es de ${dayOf(row.date)}: Bs ${rate} por USD.` };
  }

  /** Complete: own configuration with a good last test. Attention: the last test or delivery failed. Pending: the system variables send the e-mails. */
  private async mail(): Promise<OverviewItem> {
    const row = await this.prisma.tenant.mailSettings.findUnique({ where: { companyId: this.cls.get('companyId') ?? '' }, select: { enabled: true, lastTestStatus: true, lastTestAt: true, lastDeliveryStatus: true } });
    const base = { key: 'mail', title: 'Correo', link: '/settings/integrations', linkLabel: 'Ir a integraciones' };
    if (!row?.enabled) return { ...base, status: 'PENDING', detail: 'Los correos salen con la configuración del sistema.' };
    if (row.lastDeliveryStatus === 'FAILED') return { ...base, status: 'ATTENTION', detail: 'El último correo no se pudo enviar.' };
    if (row.lastTestStatus === 'FAILED') return { ...base, status: 'ATTENTION', detail: 'La última prueba de correo falló.' };
    if (row.lastTestStatus === 'OK') return { ...base, status: 'COMPLETE', detail: 'Configurado y probado.' };
    return { ...base, status: 'PENDING', detail: 'Configurado, pero falta enviar un correo de prueba.' };
  }

  /**
   * Complete: a successful backup of less than 26 h. Attention: the last one failed or is stale. Pending: there is none yet.
   * `backups` is a platform table (one dump covers every company), so it is read without the tenant filter.
   */
  private async backups(): Promise<OverviewItem> {
    const [succeeded, finished] = await Promise.all([
      this.prisma.backup.findFirst({ where: { status: 'SUCCEEDED' }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true } }),
      this.prisma.backup.findFirst({ where: { status: { in: ['SUCCEEDED', 'FAILED'] } }, orderBy: { finishedAt: 'desc' }, select: { status: true } }),
    ]);
    const base = { key: 'backups', title: 'Respaldos', link: '/settings/data', linkLabel: 'Ver respaldos' };
    const health = backupHealth(succeeded, finished, new Date());
    if (health === 'NONE') return { ...base, status: 'PENDING', detail: 'Todavía no hay ningún respaldo.' };
    if (finished?.status === 'FAILED') return { ...base, status: 'ATTENTION', detail: 'El último respaldo falló.' };
    if (health === 'ATTENTION') return { ...base, status: 'ATTENTION', detail: `El último respaldo exitoso es del ${dayOf(succeeded?.finishedAt as Date)}.` };
    return { ...base, status: 'COMPLETE', detail: `Último respaldo exitoso: ${dayOf(succeeded?.finishedAt as Date)}.` };
  }

  private async numbering(): Promise<OverviewItem> {
    // one per document type, whatever the number of branches that changed it
    const custom = (await this.prisma.tenant.documentSequence.findMany({ where: { OR: [{ prefix: { not: null } }, { padding: { not: null } }] }, distinct: ['key'], select: { key: true } })).length;
    return { key: 'numbering', title: 'Numeración de documentos', status: 'COMPLETE', detail: custom ? `${plural(custom, 'serie personalizada', 'series personalizadas')}.` : 'Se usan las series por defecto.', link: '/settings/numbering', linkLabel: 'Ver numeración' };
  }
}
