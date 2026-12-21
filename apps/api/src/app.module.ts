import { AuditModule } from './audit/audit.module';
import { AddressBookModule } from './masters/address-book.module';
import { WeightRulesModule } from './rates/weight-rules.module';
import { ChargesModule } from './rates/charges.module';
import { VendorCostModule } from './accounts/vendor-cost.module';
import { BillingModule } from './billing/billing.module';
import { Controller, Get, Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { Public } from './auth/decorators';
import { CarriersModule } from './carriers/carriers.service';
import { InvoicesModule } from './invoices/invoices.module';
import { ManifestsModule } from './manifests/manifests.module';
import { MastersModule } from './masters/masters.module';
import { SimpleMastersModule } from './masters/simple-masters.module';
import { FinanceModule } from './accounts/finance.module';
import { ReportBuilderModule } from './reports/report-builder';
import { FixedReportsModule } from './reports/fixed-reports';
import { CustomerManifestsModule } from './operations/customer-manifests';
import { OpsExtrasModule } from './operations/ops-extras.module';
import { PartySettingsModule } from './masters/party-settings';
import { PrismaModule } from './prisma/prisma.service';
import { RatesModule } from './rates/rates.module';
import { ShipmentsModule } from './shipments/shipments.module';
import { AwbDocsModule } from './shipments/awb-docs.module';
import { EInvoiceModule } from './einvoice/einvoice.module';
import { TrackingModule } from './tracking/tracking.module';
import { UsersModule } from './users/users.module';
import { DrsModule } from './drs/drs.module';
import { PickupsModule } from './pickups/pickups.module';
import { StorageModule } from './storage/storage.service';
import { TransfersModule } from './transfers/transfers.module';
import { AccountsModule } from './accounts/accounts.module';
import { PurchaseModule } from './accounts/purchase.module';
import { CrmModule } from './crm/crm.module';
import { PortalModule } from './portal/portal.module';
import { ReportsModule } from './reports/reports.module';
import { NotificationsModule } from './notifications/notifications.module';
import { DocsModule } from './docs/docs.module';
import { CustomsModule } from './customs/customs.module';
import { TallyModule } from './tally/tally.module';
import { FieldModule } from './field/field.module';
import { WalletModule } from './wallet/wallet.module';

@Controller()
class HealthController {
  @Public()
  @Get('health')
  health() {
    return { ok: true };
  }
}

@Module({
  imports: [PrismaModule, AuthModule, UsersModule, MastersModule, CarriersModule, RatesModule, ShipmentsModule, TrackingModule, ManifestsModule, InvoicesModule, StorageModule, PickupsModule, DrsModule, TransfersModule, AccountsModule, PurchaseModule, CrmModule, PortalModule, ReportsModule, NotificationsModule, CustomsModule, TallyModule, FieldModule, WalletModule, BillingModule, VendorCostModule, ChargesModule, WeightRulesModule, AddressBookModule, AwbDocsModule, EInvoiceModule, SimpleMastersModule, FinanceModule, ReportBuilderModule, FixedReportsModule, OpsExtrasModule, CustomerManifestsModule, PartySettingsModule, AuditModule, DocsModule],
  controllers: [HealthController],
})
export class AppModule {}
