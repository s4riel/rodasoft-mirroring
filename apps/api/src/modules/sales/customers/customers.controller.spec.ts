import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES } from '@rodasoft/domain';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MembershipService } from '../../access/membership.service';
import { PermissionsGuard } from '../../access/permissions.guard';
import { REQUIRED_PERMISSIONS } from '../../access/require-permissions.decorator';
import { PosController } from '../pos/pos.controller';
import { CreatePosCustomerDto, SaveCustomerDto } from './customers.dto';
import { CustomersController } from './customers.controller';

const proto = CustomersController.prototype;

describe('CustomersController permissions (HU-VEN-37)', () => {
  const contextOf = (handler: (...args: never[]) => unknown, mid: string): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => CustomersController,
      switchToHttp: () => ({ getRequest: () => ({ user: { mid } }) }),
    }) as unknown as ExecutionContext;

  const membership = {
    isActive: async () => true,
    permissions: async (mid: string) => new Set(mid === 'management' ? ['sales.customers.manage'] : ['sales.pos.use', 'crm.customers.view']),
  } as unknown as MembershipService;
  const guard = new PermissionsGuard(new Reflector(), membership);

  it.each([
    ['list', proto.list],
    ['get', proto.get],
    ['create', proto.create],
    ['update', proto.update],
  ])('answers 403 NO_PERMISSION on %s without sales.customers.manage, even to a cashier', async (_name, handler) => {
    const attempt = guard.canActivate(contextOf(handler, 'cashier'));
    await expect(attempt).rejects.toBeInstanceOf(ForbiddenException);
    await expect(attempt).rejects.toMatchObject({ response: { code: 'NO_PERMISSION' } });
  });

  it.each([
    ['list', proto.list],
    ['create', proto.create],
    ['update', proto.update],
  ])('lets a holder of sales.customers.manage use %s', async (_name, handler) => {
    await expect(guard.canActivate(contextOf(handler, 'management'))).resolves.toBe(true);
  });

  it('the default roles: Management has the permission and the cashier does not', () => {
    expect(DEFAULT_ROLES['management'].permissions).toContain('sales.customers.manage');
    expect(DEFAULT_ROLES['cashier'].permissions).not.toContain('sales.customers.manage');
    expect(DEFAULT_ROLES['cashier'].permissions).toContain('sales.pos.use');
  });

  it('the cashier’s POS routes need sales.pos.use, not the management permission', () => {
    const reflector = new Reflector();
    expect(reflector.get(REQUIRED_PERMISSIONS, PosController)).toEqual(['sales.pos.use']);
  });
});

describe('quick creation DTO (the cashier cannot set a discount or credit)', () => {
  const pipeErrors = (plain: object) => validateSync(plainToInstance(CreatePosCustomerDto, plain), { whitelist: true, forbidNonWhitelisted: true });
  const base = { name: 'Taller', documentType: 5, documentNumber: '1020304078' };

  it('accepts the quick-creation fields', () => {
    expect(pipeErrors(base)).toEqual([]);
  });

  it.each([
    ['discountType', 'PERCENT'],
    ['discountValue', '50'],
    ['creditEnabled', true],
    ['status', 'INACTIVE'],
  ])('rejects %s on the cashier route with a 400 validation error', (field, value) => {
    expect(pipeErrors({ ...base, [field]: value }).map((e) => e.property)).toEqual([field]);
  });

  it('the Management form does take them', () => {
    const errors = validateSync(
      plainToInstance(SaveCustomerDto, { ...base, creditEnabled: true, discountType: 'PERCENT', discountValue: '10.00' }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors).toEqual([]);
  });
});

describe('CustomersController credit guard (HU-CRM-05)', () => {
  const current = { id: 'c1', creditEnabled: false, discount: { type: 'NONE', value: '0.00' } };
  const build = (granted: string[]) => {
    const service = { create: jest.fn(async (body) => body), update: jest.fn(async (_id, body) => body), get: jest.fn(async () => current) };
    const membership = { permissions: async () => new Set(granted) } as unknown as MembershipService;
    const cls = { get: (key: string) => (key === 'membershipId' ? 'm1' : null) };
    return { service, controller: new CustomersController(service as never, membership, cls as never) };
  };
  const form = { name: 'A', documentType: 5, documentNumber: '1023456018', creditEnabled: false, discountType: 'NONE', discountValue: '0' };

  it('refuses to turn credit on or set a discount without crm.credit.approve, and audits nothing', async () => {
    const { controller, service } = build(['sales.customers.manage']);
    await expect(controller.create({ ...form, creditEnabled: true } as never)).rejects.toMatchObject({ response: { code: 'CUSTOMER_CREDIT_FORBIDDEN' } });
    await expect(controller.update('c1', { discountType: 'PERCENT', discountValue: '10' } as never)).rejects.toMatchObject({ response: { code: 'CUSTOMER_CREDIT_FORBIDDEN' } });
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });

  it('lets an edit through that sends the stored values back unchanged, and Management change them', async () => {
    const seller = build(['sales.customers.manage']);
    await seller.controller.update('c1', { name: 'B', creditEnabled: false, discountType: 'NONE', discountValue: '0' } as never);
    expect(seller.service.update).toHaveBeenCalled();
    const manager = build(['sales.customers.manage', 'crm.credit.approve']);
    await manager.controller.create({ ...form, creditEnabled: true } as never);
    expect(manager.service.create).toHaveBeenCalled();
  });
});
