import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES, type Permission } from '@rodasoft/domain';
import { REQUIRED_PERMISSIONS } from '../../access/require-permissions.decorator';
import { FixedAssetsController } from './fixed-assets.controller';

/** What each route of the fixed assets module asks for (HU-CON-29, 30). */
describe('Fixed assets permissions', () => {
  const reflector = new Reflector();
  const proto = FixedAssetsController.prototype as unknown as Record<string, () => unknown>;
  const needs = (method: string) => reflector.get<Permission[]>(REQUIRED_PERMISSIONS, proto[method] as () => unknown);
  const methods = Object.getOwnPropertyNames(FixedAssetsController.prototype).filter((name) => name !== 'constructor');

  it.each(['listCategories', 'getCategory', 'listAssets', 'formContext', 'getAsset', 'listRuns', 'previewRun'])('%s needs accounting.assets.view', (method) => {
    expect(needs(method)).toEqual(['accounting.assets.view']);
  });

  it.each(['createCategory', 'updateCategory', 'createAsset', 'updateAsset', 'dispose', 'postRun', 'cancelRun'])('%s needs accounting.assets.manage', (method) => {
    expect(needs(method)).toEqual(['accounting.assets.manage']);
  });

  it('every route of the controller is guarded', () => {
    expect(methods.filter((method) => !needs(method))).toEqual([]);
  });

  it('the administrator and management hold both permissions; a cashier holds none', () => {
    expect(DEFAULT_ROLES['admin']?.permissions).toEqual(expect.arrayContaining(['accounting.assets.view', 'accounting.assets.manage']));
    expect(DEFAULT_ROLES['management']?.permissions).toEqual(expect.arrayContaining(['accounting.assets.view', 'accounting.assets.manage']));
    expect(DEFAULT_ROLES['cashier']?.permissions.filter((permission) => permission.startsWith('accounting.assets'))).toEqual([]);
  });
});
