import { auditActionLabel, auditEntityLabel } from './audit-labels';

describe('audit labels', () => {
  it('names an action by its module and verb', () => {
    expect(auditActionLabel('reports.exported')).toBe('Reportes · exportación');
    expect(auditActionLabel('auth.login')).toBe('Acceso · inicio de sesión');
    expect(auditActionLabel('sales.sale.cancellation-approve')).toBe('Ventas y POS · anulación aprobada');
    expect(auditActionLabel('invoicing.book.export')).toBe('Facturación · exportación');
  });

  it('keeps the words of an unknown module or verb instead of failing', () => {
    expect(auditActionLabel('sales.sale.foo-bar')).toBe('Ventas y POS · foo bar');
    expect(auditActionLabel('widgets.spin')).toBe('widgets · spin');
    expect(auditActionLabel('single')).toBe('single');
  });

  it('names an entity, and keeps an unknown or empty one', () => {
    expect(auditEntityLabel('VatBook')).toBe('Libro IVA');
    expect(auditEntityLabel('Sale')).toBe('Venta');
    expect(auditEntityLabel('Mystery')).toBe('Mystery');
    expect(auditEntityLabel(null)).toBe('');
  });
});
