/** Rules of the customer Excel importer (HU-CRM-12): columns and row validation. Pure, no I/O; modelled on `product-import.ts`. */
import { IdentityDocumentType, validateInvoiceDocument } from './nit';
import { normalizeImportText } from './product-import';

export const CUSTOMER_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const CUSTOMER_IMPORT_MAX_ROWS = 2000;

export type CustomerImportField = 'name' | 'nit' | 'sector' | 'seller' | 'city' | 'address' | 'email' | 'phone';

/** Headers of the template, in Spanish as the user sees them in Excel. */
export const CUSTOMER_IMPORT_COLUMNS: readonly { header: string; field: CustomerImportField; required: boolean }[] = [
  { header: 'Razón social', field: 'name', required: true },
  { header: 'NIT', field: 'nit', required: true },
  { header: 'Sector', field: 'sector', required: false },
  { header: 'Vendedor (correo)', field: 'seller', required: false },
  { header: 'Ciudad', field: 'city', required: false },
  { header: 'Dirección', field: 'address', required: false },
  { header: 'Correo', field: 'email', required: false },
  { header: 'Teléfono', field: 'phone', required: false },
];

export const CUSTOMER_IMPORT_ERRORS_HEADER = 'Errores';

export type CustomerImportIssueCode =
  | 'NAME_REQUIRED'
  | 'NIT_REQUIRED'
  | 'NIT_INVALID'
  | 'DUPLICATE_IN_FILE'
  | 'CUSTOMER_EXISTS'
  | 'SECTOR_NOT_FOUND'
  | 'SELLER_NOT_FOUND'
  | 'EMAIL_INVALID';

export interface CustomerImportRow {
  rowNumber: number;
  name: string;
  nit: string;
  sector: string;
  seller: string;
  city: string;
  address: string;
  email: string;
  phone: string;
}

export interface CustomerImportLookups {
  /** Sectors of the company by `normalizeImportText(name)`. */
  sectors: ReadonlyMap<string, string>;
  /** Selling users by lower-cased e-mail. */
  sellers: ReadonlyMap<string, string>;
  /** NITs the company already has (normalized). */
  existingNits: ReadonlySet<string>;
}

export interface CustomerImportRowResult {
  rowNumber: number;
  status: 'valid' | 'error';
  name: string;
  nit: string;
  errors: CustomerImportIssueCode[];
  /** Only for a valid row. */
  data: { name: string; nit: string; sectorId: string | null; assignedUserId: string | null; city: string | null; address: string | null; email: string | null; phone: string | null } | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function emptyCustomerImportRow(rowNumber: number): CustomerImportRow {
  return { rowNumber, name: '', nit: '', sector: '', seller: '', city: '', address: '', email: '', phone: '' };
}

/** Validates the rows: required fields, NIT format, repeats inside the file and against the company, sector and seller lookups. */
export function validateCustomerImportRows(rows: readonly CustomerImportRow[], lookups: CustomerImportLookups): CustomerImportRowResult[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const errors: CustomerImportIssueCode[] = [];
    const name = row.name.trim();
    let nit = '';
    if (!name) errors.push('NAME_REQUIRED');
    if (!row.nit.trim()) errors.push('NIT_REQUIRED');
    else {
      const document = validateInvoiceDocument(IdentityDocumentType.NIT, row.nit);
      if (!document.valid) errors.push('NIT_INVALID');
      else {
        nit = document.documentNumber;
        if (seen.has(nit)) errors.push('DUPLICATE_IN_FILE');
        else if (lookups.existingNits.has(nit)) errors.push('CUSTOMER_EXISTS');
        seen.add(nit);
      }
    }
    let sectorId: string | null = null;
    if (row.sector.trim()) {
      sectorId = lookups.sectors.get(normalizeImportText(row.sector)) ?? null;
      if (!sectorId) errors.push('SECTOR_NOT_FOUND');
    }
    let assignedUserId: string | null = null;
    if (row.seller.trim()) {
      assignedUserId = lookups.sellers.get(row.seller.trim().toLowerCase()) ?? null;
      if (!assignedUserId) errors.push('SELLER_NOT_FOUND');
    }
    if (row.email.trim() && !EMAIL.test(row.email.trim())) errors.push('EMAIL_INVALID');
    const valid = errors.length === 0;
    return {
      rowNumber: row.rowNumber,
      status: valid ? 'valid' : 'error',
      name,
      nit: nit || row.nit.trim(),
      errors,
      data: valid
        ? {
            name,
            nit,
            sectorId,
            assignedUserId,
            city: row.city.trim() || null,
            address: row.address.trim() || null,
            email: row.email.trim() || null,
            phone: row.phone.trim() || null,
          }
        : null,
    };
  });
}

export interface CustomerImportSummary {
  total: number;
  valid: number;
  withErrors: number;
}

export function summarizeCustomerImport(results: readonly CustomerImportRowResult[]): CustomerImportSummary {
  const valid = results.filter((result) => result.status === 'valid').length;
  return { total: results.length, valid, withErrors: results.length - valid };
}

const ISSUE_TEXT: Record<CustomerImportIssueCode, string> = {
  NAME_REQUIRED: 'Falta la razón social',
  NIT_REQUIRED: 'Falta el NIT',
  NIT_INVALID: 'El NIT no es válido',
  DUPLICATE_IN_FILE: 'NIT repetido en el archivo',
  CUSTOMER_EXISTS: 'Ya existe un cliente con este NIT',
  SECTOR_NOT_FOUND: 'El sector no existe',
  SELLER_NOT_FOUND: 'El vendedor no existe',
  EMAIL_INVALID: 'El correo no es válido',
};

/** The Spanish text of an issue, for the preview table and the error report. */
export function describeCustomerImportIssue(code: CustomerImportIssueCode): string {
  return ISSUE_TEXT[code];
}

// --- API contracts ---

export interface CustomerImportPreviewRow {
  rowNumber: number;
  name: string;
  nit: string;
  status: 'valid' | 'error';
  errors: CustomerImportIssueCode[];
}

/** `POST /crm/customers/import/preview`. */
export interface CustomerImportPreviewResponse {
  summary: CustomerImportSummary;
  rows: CustomerImportPreviewRow[];
  unknownColumns: string[];
}

/** `POST /crm/customers/import/commit`: the valid rows are imported; the ones that failed at the last moment (a parallel import) are listed. */
export interface CustomerImportCommitResponse {
  created: number;
  skipped: number;
  failed: { rowNumber: number; errors: CustomerImportIssueCode[] }[];
}
