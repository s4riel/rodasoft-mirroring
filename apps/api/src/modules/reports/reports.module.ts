import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module';
import { InvoicingModule } from '../invoicing/invoicing.module';
import { PurchasingModule } from '../purchasing/purchasing.module';
import { ReportExportService } from './common/report-export.service';
import { ReportReader } from './common/report-reader.service';
import { ReportScopeService } from './common/report-scope.service';
import { ReportTableExporter } from './common/report-table-exporter.service';
import { ReportUserService } from './common/report-user.service';
import { AuditReportController } from './audit/audit-report.controller';
import { AuditReportService } from './audit/audit-report.service';
import { FinanceReportController } from './finance/finance-report.controller';
import { FinanceReportService } from './finance/finance-report.service';
import { FiscalReportController } from './fiscal/fiscal-report.controller';
import { FiscalReportService } from './fiscal/fiscal-report.service';
import { InventoryReportController } from './inventory/inventory-report.controller';
import { InventoryReportService } from './inventory/inventory-report.service';
import { PurchasingReportController } from './purchasing/purchasing-report.controller';
import { PurchasingReportService } from './purchasing/purchasing-report.service';
import { SalesReportController } from './sales/sales-report.controller';
import { SalesReportService } from './sales/sales-report.service';

import { DashboardModule } from '../dashboard/dashboard.module';
import { SalesDashboardProvider } from './sales/sales-dashboard.provider';

/**
 * Reports and dashboard (HU-REP-01…07). Read-only: it never changes the state of a document. Block A holds the shared pieces; each
 * area adds its controllers and services (`GET /reports/<area>/<report>` and `/export`, guarded by `reports.<area>.view`).
 */
@Module({
  imports: [InvoicingModule, AccountingModule, PurchasingModule, DashboardModule],
  controllers: [SalesReportController, InventoryReportController, FiscalReportController, AuditReportController, PurchasingReportController, FinanceReportController],
  providers: [ReportScopeService, ReportReader, ReportExportService, ReportUserService, ReportTableExporter, SalesReportService, SalesDashboardProvider, InventoryReportService, FiscalReportService, AuditReportService, PurchasingReportService, FinanceReportService],
  exports: [ReportScopeService, ReportReader, ReportExportService, ReportUserService, ReportTableExporter],
})
export class ReportsModule {}
