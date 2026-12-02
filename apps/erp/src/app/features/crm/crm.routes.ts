import { Route } from '@angular/router';
import { crmHomeRedirect, requiresCrmPermission, requiresCrmTab } from './crm-permission.guard';
import { CRM_TABS } from './crm-tabs';

const mayManageCustomers = requiresCrmPermission('crm.customers.manage', 'No tienes permiso para gestionar clientes.', '/crm/customers');
const mayApproveCredit = requiresCrmPermission('crm.credit.approve', 'Solo Gerencia define el plazo de crédito y el descuento.', '/crm/credits');
const mayManageOpportunities = requiresCrmPermission('crm.opportunities.manage', 'No tienes permiso para gestionar oportunidades.', '/crm/opportunities');
const mayManageSegments = requiresCrmPermission('crm.segments.manage', 'No tienes permiso para gestionar segmentos.', '/crm/segments');

/** Every tab of the CRM and the screens that hang from it. */
const BUILT_TABS: Record<string, Pick<Route, 'loadComponent' | 'children'>> = {
  customers: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./customers/customers.page').then((m) => m.CrmCustomersPage) },
      { path: 'new', title: 'Nuevo cliente · ERP', canActivate: [mayManageCustomers], loadComponent: () => import('./customers/customer-form.page').then((m) => m.CrmCustomerFormPage) },
      { path: ':id/edit', title: 'Editar cliente · ERP', canActivate: [mayManageCustomers], loadComponent: () => import('./customers/customer-form.page').then((m) => m.CrmCustomerFormPage) },
      { path: ':id', title: 'Cliente · ERP', loadComponent: () => import('./customers/customer-detail.page').then((m) => m.CrmCustomerDetailPage) },
    ],
  },
  opportunities: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./opportunities/opportunities-board.page').then((m) => m.OpportunitiesBoardPage) },
      { path: 'new', title: 'Nueva oportunidad · ERP', canActivate: [mayManageOpportunities], loadComponent: () => import('./opportunities/opportunity-form.page').then((m) => m.OpportunityFormPage) },
      { path: ':id/edit', title: 'Editar oportunidad · ERP', canActivate: [mayManageOpportunities], loadComponent: () => import('./opportunities/opportunity-form.page').then((m) => m.OpportunityFormPage) },
      { path: ':id', title: 'Oportunidad · ERP', loadComponent: () => import('./opportunities/opportunity-detail.page').then((m) => m.OpportunityDetailPage) },
    ],
  },
  'follow-up': {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./activities/follow-up.page').then((m) => m.FollowUpPage) },
      { path: 'overdue', title: 'Actividades vencidas · ERP', loadComponent: () => import('./activities/overdue-activities.page').then((m) => m.OverdueActivitiesPage) },
    ],
  },
  segments: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./segments/segments.page').then((m) => m.SegmentsPage) },
      { path: 'new', title: 'Nuevo segmento · ERP', canActivate: [mayManageSegments], loadComponent: () => import('./segments/segment-form.page').then((m) => m.SegmentFormPage) },
      { path: ':id/edit', title: 'Editar segmento · ERP', canActivate: [mayManageSegments], loadComponent: () => import('./segments/segment-form.page').then((m) => m.SegmentFormPage) },
    ],
  },
  credits: {
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./credits/credits.page').then((m) => m.CrmCreditsPage) },
      { path: ':id', title: 'Plazo y descuento · ERP', canActivate: [mayApproveCredit], loadComponent: () => import('./credits/credit-form.page').then((m) => m.CrmCreditFormPage) },
    ],
  },
};

/** The tab route is guarded with the tab's permissions, so a screen the user cannot use is not reachable by typing its URL either. */
const tabRoutes: Route[] = CRM_TABS.map((tab) => ({
  path: tab.path,
  title: `${tab.label} · ERP`,
  canActivate: [requiresCrmTab(tab)],
  data: { title: tab.label },
  ...(BUILT_TABS[tab.key] as Pick<Route, 'loadComponent' | 'children'>),
}));

export const CRM_ROUTES: Route[] = [
  {
    path: '',
    loadComponent: () => import('./crm-layout.page').then((m) => m.CrmLayoutPage),
    children: [{ path: '', pathMatch: 'full', redirectTo: crmHomeRedirect }, ...tabRoutes],
  },
];
