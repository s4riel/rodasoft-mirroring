import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES } from '@rodasoft/domain';
import { REQUIRED_PERMISSIONS } from '../access/require-permissions.decorator';
import { PurchaseOrdersController } from './orders/orders.controller';
import { SuppliersController } from './suppliers/suppliers.controller';

/** Reading suppliers and orders is `*.view`; changing them is `suppliers.manage` and `orders.create` (HU-COM-01, 02, 07…10). */
describe('purchasing permissions', () => {
  const reflector = new Reflector();
  const required = (controller: new (...args: never[]) => unknown, method: string) =>
    reflector.get(REQUIRED_PERMISSIONS, (controller.prototype as Record<string, () => unknown>)[method]);

  it.each(['list', 'countries', 'export', 'detail', 'downloadDocument'])('SuppliersController.%s needs purchasing.suppliers.view', (method) => {
    expect(required(SuppliersController, method)).toEqual(['purchasing.suppliers.view']);
  });

  it.each(['checkNit', 'create', 'update', 'verifyNit', 'deactivate', 'reactivate', 'remove', 'uploadDocument', 'removeDocument'])(
    'SuppliersController.%s needs purchasing.suppliers.manage',
    (method) => {
      expect(required(SuppliersController, method)).toEqual(['purchasing.suppliers.manage']);
    },
  );

  it.each(['list', 'context', 'detail'])('PurchaseOrdersController.%s needs purchasing.orders.view', (method) => {
    expect(required(PurchaseOrdersController, method)).toEqual(['purchasing.orders.view']);
  });

  it.each(['productSearch', 'create', 'update', 'submit', 'cancel'])('PurchaseOrdersController.%s needs purchasing.orders.create', (method) => {
    expect(required(PurchaseOrdersController, method)).toEqual(['purchasing.orders.create']);
  });

  it('every route of both controllers has a permission', () => {
    for (const controller of [SuppliersController, PurchaseOrdersController]) {
      const methods = Object.getOwnPropertyNames(controller.prototype).filter((name) => name !== 'constructor' && name !== 'file');
      for (const method of methods) expect(required(controller, method)).toBeDefined();
    }
  });

  it('Warehouse prepares orders and Accounting only reads them; neither approves nor manages suppliers', () => {
    const warehouse = DEFAULT_ROLES['warehouse'].permissions;
    expect(warehouse).toEqual(expect.arrayContaining(['purchasing.suppliers.view', 'purchasing.orders.view', 'purchasing.orders.create']));
    expect(warehouse).not.toContain('purchasing.orders.approve');
    expect(warehouse).not.toContain('purchasing.suppliers.manage');
    const accountant = DEFAULT_ROLES['accountant'].permissions;
    expect(accountant).toEqual(expect.arrayContaining(['purchasing.suppliers.view', 'purchasing.orders.view']));
    expect(accountant).not.toContain('purchasing.orders.create');
    expect(DEFAULT_ROLES['management'].permissions).toEqual(expect.arrayContaining(['purchasing.suppliers.manage', 'purchasing.orders.approve']));
  });
});
