import { Reflector } from '@nestjs/core';
import { REQUIRED_PERMISSIONS } from '../access/require-permissions.decorator';
import { AuditReportController } from './audit/audit-report.controller';
import { FiscalReportController } from './fiscal/fiscal-report.controller';
import { InventoryReportController } from './inventory/inventory-report.controller';
import { SalesReportController } from './sales/sales-report.controller';
import { formatNumberEs } from './common/report-table-file';

const reflector = new Reflector();

/** Every route of a controller and the permission that guards it (the route's own, else the controller's). */
function guards(controller: { prototype: object }): [string, unknown][] {
  return Object.getOwnPropertyNames(controller.prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => {
      const handler = (controller.prototype as Record<string, never>)[name];
      return [name, reflector.get(REQUIRED_PERMISSIONS, handler) ?? reflector.get(REQUIRED_PERMISSIONS, controller as never)];
    });
}

describe('report permissions', () => {
  it.each([
    ['sales', SalesReportController, 'reports.sales.view'],
    ['inventory', InventoryReportController, 'reports.inventory.view'],
    ['fiscal', FiscalReportController, 'reports.fiscal.view'],
    ['audit', AuditReportController, 'audit.view'],
  ] as const)('every %s route needs its own area permission and nothing else', (_area, controller, permission) => {
    const routes = guards(controller);
    expect(routes.length).toBeGreaterThan(0);
    for (const [, required] of routes) expect(required).toEqual([permission]);
  });

  it('the audit viewer has only read routes', () => {
    expect(Object.getOwnPropertyNames(AuditReportController.prototype).sort()).toEqual(['constructor', 'detail', 'filters', 'list']);
  });
});

describe('formatNumberEs', () => {
  it('groups thousands with dots and uses a decimal comma', () => {
    expect(formatNumberEs('1234567.5', 2)).toBe('1.234.567,50');
    expect(formatNumberEs('-12.345', 2)).toBe('-12,34');
    expect(formatNumberEs('12', 0)).toBe('12');
  });
});
