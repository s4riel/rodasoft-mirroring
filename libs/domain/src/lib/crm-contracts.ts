/** API contracts of the CRM module (HU-CRM-01…12), shared by the API and the ERP. Money is a decimal string, days are `YYYY-MM-DD`, instants are ISO 8601. */
import type { CompanySettings, CrmOpenStage } from './company-settings';
import type {
  CreditMode,
  CreditStatus,
  CreditTermDescription,
  CrmActivityType,
  OpportunityLostReason,
  SegmentExportFormat,
  SegmentRules,
  SegmentStatus,
} from './crm';
import type { CustomerDiscountType } from './sales-pricing';
import type { OpportunityMachineStage } from './state-machine';

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

// ── Options ──

export interface CrmSector {
  id: string;
  name: string;
}

export interface CrmSeller {
  id: string;
  name: string;
}

/** What the forms and filters need (`GET /crm/options`). */
export interface CrmOptions {
  sectors: CrmSector[];
  sellers: CrmSeller[];
  creditTermDays: number[];
  opportunityStages: CrmOpenStage[];
  stageProbabilities: CompanySettings['crm.stageProbabilities'];
  opportunitySuggestThreshold: string;
  reminderChannels: CompanySettings['crm.reminderChannels'];
  /** The caller sees every seller's records (`crm.visibility = ALL` or `crm.customers.view-all`). */
  seesAll: boolean;
}

// ── Customers (HU-CRM-01, 06) ──

export interface CrmCustomerListQuery {
  q?: string;
  sectorId?: string;
  /** `CASH`, `UNTIL` ("Fecha personalizada") or a number of days. */
  term?: string;
  sellerId?: string;
  status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
  page?: number;
  pageSize?: number;
}

export interface CrmCustomerListItem {
  id: string;
  code: string;
  name: string;
  documentNumber: string;
  sectorId: string | null;
  sectorName: string | null;
  discount: { type: CustomerDiscountType; value: string };
  /** What the customer owes on credit sales. */
  balance: string;
  term: CreditTermDescription;
  creditStatus: CreditStatus;
  assignedUserId: string | null;
  assignedUserName: string | null;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface CrmCustomerListResponse extends Page<CrmCustomerListItem> {
  totals: { customers: number; balance: string };
}

export interface CrmCustomerDetail {
  id: string;
  code: string;
  name: string;
  documentType: number;
  documentNumber: string;
  complement: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  address: string | null;
  sectorId: string | null;
  sectorName: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  creditEnabled: boolean;
  creditTermDays: number | null;
  creditUntil: string | null;
  discount: { type: CustomerDiscountType; value: string };
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
  updatedByName: string | null;
  /** Set when the SIAT could not be asked: the customer was saved, its NIT is not verified online. */
  warning?: 'SIAT_UNAVAILABLE';
}

export interface SaveCrmCustomerInput {
  name: string;
  documentType: number;
  documentNumber: string;
  complement?: string | null;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
  address?: string | null;
  sectorId?: string | null;
  assignedUserId?: string | null;
  status?: 'ACTIVE' | 'INACTIVE';
  /** Only with `crm.credit.approve`. */
  discountType?: CustomerDiscountType;
  discountValue?: string;
  /** `updatedAt` of the record the form was loaded from: a newer one means someone else saved first. */
  expectedUpdatedAt?: string;
}

// ── Contacts (HU-CRM-07) ──

export interface CustomerContactItem {
  id: string;
  customerId: string;
  name: string;
  role: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  note: string | null;
  isPrimary: boolean;
}

export interface SaveContactInput {
  name: string;
  role?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  note?: string | null;
  isPrimary?: boolean;
}

// ── Credit (HU-CRM-05) ──

export interface CrmCreditListQuery {
  term?: string;
  status?: CreditStatus;
  sellerId?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface CrmCreditListItem {
  id: string;
  code: string;
  name: string;
  term: CreditTermDescription;
  discount: { type: CustomerDiscountType; value: string };
  balance: string;
  overdue: string;
  creditStatus: CreditStatus;
  assignedUserName: string | null;
}

export interface SetCreditInput {
  mode: CreditMode;
  termDays?: number | null;
  until?: string | null;
  discountType: CustomerDiscountType;
  discountValue: string;
  reason: string;
}

// ── 360° (HU-CRM-08) ──

export interface CustomerDocumentFile {
  id: string;
  name: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface CustomerOverview {
  customer: CrmCustomerDetail;
  /** Completed sales of the La Paz year, less approved returns. */
  purchasesYear: string;
  year: number;
  lastPurchaseDay: string | null;
  nextDueDay: string | null;
  balance: string;
  overdue: string;
  openCreditSales: number;
  creditStatus: CreditStatus;
  term: CreditTermDescription;
  recentDocuments: CustomerHistoryItem[];
  files: CustomerDocumentFile[];
  /** Open opportunities and the next pending activity of the customer. */
  openOpportunities: number;
  nextActivity: { id: string; type: CrmActivityType; scheduledAt: string } | null;
}

export type CustomerHistoryKind = 'SALE' | 'INVOICE' | 'QUOTE';

export interface CustomerHistoryItem {
  kind: CustomerHistoryKind;
  id: string;
  number: string;
  day: string;
  dueDay: string | null;
  total: string;
  status: string;
}

// ── Opportunities (HU-CRM-02, 09) ──

export interface OpportunityCard {
  id: string;
  number: string;
  stage: OpportunityMachineStage;
  customerId: string;
  customerName: string;
  quoteId: string | null;
  quoteNumber: string | null;
  quoteStatus: string | null;
  amount: string;
  expectedCloseDate: string;
  ownerId: string;
  ownerName: string;
  /** The stage's win probability in percent. */
  probability: number;
  updatedAt: string;
}

export interface OpportunityBoardColumn {
  stage: OpportunityMachineStage;
  count: number;
  items: OpportunityCard[];
}

export interface OpportunityBoard {
  columns: OpportunityBoardColumn[];
}

export interface OpportunityBoardQuery {
  q?: string;
  sectorId?: string;
  stage?: OpportunityMachineStage;
  ownerId?: string;
}

export interface OpportunityDetail extends OpportunityCard {
  customerCode: string;
  lostReason: OpportunityLostReason | null;
  lostComment: string | null;
  closedAt: string | null;
  lastOpenStage: OpportunityMachineStage;
  createdAt: string;
  quoteLines: { productId: string; code: string; name: string; quantity: number; unitPrice: string; lineTotal: string; stock: number; minStock: number | null; lowStock: boolean }[];
  nextActivity: ActivityItem | null;
  history: ActivityItem[];
  /** The stage the "Pasar a …" action goes to; null when closed. */
  nextStage: OpportunityMachineStage | null;
}

export interface SaveOpportunityInput {
  customerId: string;
  quoteId?: string | null;
  /** Defaults to the total of the quote. */
  amount?: string;
  expectedCloseDate: string;
  ownerId?: string;
  stage?: CrmOpenStage;
  expectedUpdatedAt?: string;
}

export interface ChangeStageInput {
  stage: OpportunityMachineStage;
  lostReason?: OpportunityLostReason;
  lostComment?: string | null;
  expectedUpdatedAt: string;
}

// ── Activities (HU-CRM-03, 10) ──

export interface ActivityItem {
  id: string;
  type: CrmActivityType;
  customerId: string;
  customerName: string;
  contactId: string | null;
  contactName: string | null;
  contactWhatsapp: string | null;
  opportunityId: string | null;
  opportunityNumber: string | null;
  ownerId: string;
  ownerName: string;
  scheduledAt: string;
  completedAt: string | null;
  note: string | null;
  result: string | null;
  /** Whole La Paz days late; 0 when it is not overdue. */
  delayDays: number;
  timing: 'DONE' | 'OVERDUE' | 'TODAY' | 'UPCOMING';
}

export interface SaveCrmActivityInput {
  type: CrmActivityType;
  customerId: string;
  contactId?: string | null;
  opportunityId?: string | null;
  note?: string | null;
  /** A done activity: what happened. Without `scheduledAt` it is logged as done now. */
  result?: string | null;
  /** Schedule it for later instead of logging it as done. */
  scheduledAt?: string | null;
  ownerId?: string;
  /** Schedule the next one right away. */
  next?: NextActivityInput | null;
}

export interface NextActivityInput {
  day: string;
  time: string;
  note?: string | null;
}

export interface CompleteActivityInput {
  result: string;
  next?: NextActivityInput | null;
}

export interface ActivityAgendaQuery {
  /** Any day of the week to show, `YYYY-MM-DD`; today by default. */
  weekOf?: string;
  customerId?: string;
  type?: CrmActivityType;
  state?: 'PENDING' | 'DONE' | 'OVERDUE';
  ownerId?: string;
}

export interface ActivityAgenda {
  from: string;
  to: string;
  today: string;
  days: { day: string; items: ActivityItem[] }[];
}

export interface ActivitySummary {
  scheduled: number;
  overdue: number;
  doneThisWeek: number;
  opportunitiesWithTask: number;
}

export interface OverdueActivityQuery {
  type?: CrmActivityType;
  /** Minimum days late. */
  minDelayDays?: number;
  ownerId?: string;
  page?: number;
  pageSize?: number;
}

export interface RescheduleActivitiesInput {
  ids: string[];
  scheduledAt: string;
}

export interface PendingCount {
  overdue: number;
  today: number;
  total: number;
}

// ── Segments (HU-CRM-04, 11) ──

export interface CrmSegmentListQuery {
  rule?: 'SECTOR' | 'LAST_PURCHASE' | 'DISCOUNT' | 'CREDIT_TERM' | 'SELLER';
  status?: SegmentStatus;
  ownerId?: string;
  page?: number;
  pageSize?: number;
}

export interface CrmSegmentItem {
  id: string;
  code: string;
  name: string;
  rules: SegmentRules;
  status: SegmentStatus;
  ownerId: string;
  ownerName: string;
  customers: number;
  purchasesYear: string;
}

export interface CrmSegmentListResponse extends Page<CrmSegmentItem> {
  totals: { customers: number; purchasesYear: string };
}

export interface SaveSegmentInput {
  name: string;
  rules: SegmentRules;
  status: SegmentStatus;
}

export interface SegmentMember {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  term: CreditTermDescription;
  discount: { type: CustomerDiscountType; value: string };
}

export interface SegmentPreview {
  matching: number;
  total: number;
  sample: SegmentMember[];
}

export interface SegmentExportQuery {
  format: SegmentExportFormat;
}
