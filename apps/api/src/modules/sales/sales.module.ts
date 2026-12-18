import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { InventoryModule } from '../inventory/inventory.module';
import { ApprovalsController } from './approvals/approvals.controller';
import { ApprovalsInboxService } from './approvals/approvals-inbox.service';
import { CashController, CashMovementsController } from './cash/cash.controller';
import { CashClosingService } from './cash/cash-closing.service';
import { CashMovementsService } from './cash/cash-movements.service';
import { CashShiftHistoryService } from './cash/cash-shift-history.service';
import { CashShiftReviewService } from './cash/cash-shift-review.service';
import { CashShiftSummaryService } from './cash/cash-shift-summary.service';
import { CashRegistersService } from './cash/cash-registers.service';
import { CashShiftsService } from './cash/cash-shifts.service';
import { CustomersController } from './customers/customers.controller';
import { CustomersService } from './customers/customers.service';
import { SalesOrderDispatchService } from './orders/sales-order-dispatch.service';
import { SalesOrdersController } from './orders/sales-orders.controller';
import { SalesOrdersService } from './orders/sales-orders.service';
import { QuoteLifecycleService } from './quotes/quote-lifecycle.service';
import { QuotesController } from './quotes/quotes.controller';
import { QuotesService } from './quotes/quotes.service';
import { PosController } from './pos/pos.controller';
import { PricesController } from './pricing/prices.controller';
import { PriceBulkService } from './pricing/price-bulk.service';
import { PricesService } from './pricing/prices.service';
import { PosCatalogService } from './pos/pos-catalog.service';
import { PosCheckoutService } from './pos/pos-checkout.service';
import { PosEquivalentsService } from './pos/pos-equivalents.service';
import { PosPaymentService } from './pos/pos-payment.service';
import { PosCardPaymentService } from './pos/pos-card-payment.service';
import { PosQrPaymentService } from './pos/pos-qr-payment.service';
import { PosProductSheetService } from './pos/pos-product-sheet.service';
import { SaleReturnsController } from './returns/sale-returns.controller';
import { SaleReturnsService } from './returns/sale-returns.service';
import { SaleReturnsQueryService } from './returns/sale-returns-query.service';
import { SaleCancellationController } from './sales/sale-cancellation.controller';
import { SaleCancellationService } from './sales/sale-cancellation.service';
import { SaleReceiptController } from './sales/sale-receipt.controller';
import { SaleReceiptService } from './sales/sale-receipt.service';
import { SaleVisibilityService } from './sales/sale-visibility.service';
import { SalesHistoryController } from './sales/sales-history.controller';
import { SalesHistoryService } from './sales/sales-history.service';
import { MockPaymentProvider } from './payments/mock-payment.provider';
import { PAYMENT_PROVIDERS, type PaymentProviderRegistry } from './payments/payment-provider';

import { DashboardModule } from '../dashboard/dashboard.module';
import { ApprovalsDashboardProvider } from './approvals/approvals-dashboard.provider';
import { CashDashboardProvider } from './cash/cash-dashboard.provider';
import { OrdersDashboardProvider } from './orders/orders-dashboard.provider';

/**
 * Sales and POS. HU-VEN-00 laid the foundations (payment providers); HU-VEN-01 adds the cash register opening
 * (`cash/`); HU-VEN-02 the POS search and cart (`pos/`); HU-VEN-03 the equivalents of an out-of-stock product; HU-VEN-04 the product sheet inside the POS; HU-VEN-05 and 37 the customers (`customers/`) and the customer of the cart. The next stories add their controllers and services here, split into sub-folders (`pos`, `quotes`,
 * `orders`, `pricing`, `approvals`) as the module grows. HU-VEN-22 and 23 add the cash movements, the shift summary and the closing (`cash/`);
 * HU-VEN-24 and 25 the review of a closing and the shift history (`cash/`); HU-VEN-26 the price list and the price edit (`pricing/`);
 * HU-VEN-27 the bulk price update (`pricing/`); HU-VEN-29 the approvals inbox (`approvals/`).
 */
@Module({
  // the POS reads the inventory's equivalences (HU-VEN-03) and product sheet (HU-VEN-04)
  imports: [InventoryModule, DashboardModule],
  controllers: [ApprovalsController, CashController, CashMovementsController, CustomersController, PosController, PricesController, QuotesController, SalesOrdersController, SaleCancellationController, SaleReturnsController, SaleReceiptController, SalesHistoryController],
  providers: [
    CashRegistersService,
    CashShiftsService,
    CashShiftSummaryService,
    CashMovementsService,
    CashClosingService,
    CashShiftHistoryService,
    CashShiftReviewService,
    PricesService,
    PriceBulkService,
    ApprovalsInboxService,
    ApprovalsDashboardProvider,
    CashDashboardProvider,
    OrdersDashboardProvider,
    StorageService,
    CustomersService,
    PosCatalogService,
    QuotesService,
    QuoteLifecycleService,
    SalesOrdersService,
    SalesOrderDispatchService,
    PosCheckoutService,
    PosPaymentService,
    PosQrPaymentService,
    PosCardPaymentService,
    SaleCancellationService,
    SaleReturnsService,
    SaleReturnsQueryService,
    SaleReceiptService,
    SaleVisibilityService,
    SalesHistoryService,
    PosEquivalentsService,
    PosProductSheetService,
    MockPaymentProvider,
    {
      // decisions #6 and #8: both methods use the mock adapter until the real providers are chosen
      provide: PAYMENT_PROVIDERS,
      useFactory: (mock: MockPaymentProvider): PaymentProviderRegistry => ({ QR: mock, CARD: mock }),
      inject: [MockPaymentProvider],
    },
  ],
  // the POS stories call `CashShiftsService.requireOpenShift()` before any cart or payment action
  exports: [PAYMENT_PROVIDERS, CashShiftsService, SaleVisibilityService, SaleCancellationService, CustomersService],
})
export class SalesModule {}
