import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ActivityModule } from './activity/activity.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { BranchesModule } from './branches/branches.module';
import { CashShiftsModule } from './cash-shifts/cash-shifts.module';
import { CategoriesModule } from './categories/categories.module';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';
import { CustomersModule } from './customers/customers.module';
import { ExpensesModule } from './expenses/expenses.module';
import { EventsModule } from './events/events.module';
import { FxRatesModule } from './fx-rates/fx-rates.module';
import { GiftCardsModule } from './gift-cards/gift-cards.module';
import { HealthModule } from './health/health.module';
import { InventoryModule } from './inventory/inventory.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProductsModule } from './products/products.module';
import { PromoCodesModule } from './promo-codes/promo-codes.module';
import { PurchasingModule } from './purchasing/purchasing.module';
import { SalesOrderItemsModule } from './sales-order-items/sales-order-items.module';
import { SalesOrdersModule } from './sales-orders/sales-orders.module';
import { StockCountsModule } from './stock-counts/stock-counts.module';
import { StockMovementsModule } from './stock-movements/stock-movements.module';
import { StockTransfersModule } from './stock-transfers/stock-transfers.module';
import { StatisticsModule } from './statistics/statistics.module';
import { StoresModule } from './stores/stores.module';
import { UsersModule } from './users/users.module';
import { WebhooksModule } from './webhooks/webhooks.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: Number(process.env.API_THROTTLE_LIMIT) || 120,
        skipIf: () => process.env.THROTTLE_DISABLED === 'true',
      },
    ]),
    PrismaModule,
    AuthModule,
    HealthModule,
    UsersModule,
    ActivityModule,
    StoresModule,
    BranchesModule,
    CashShiftsModule,
    ExpensesModule,
    EventsModule,
    FxRatesModule,
    GiftCardsModule,
    WebhooksModule,
    NotificationsModule,
    CategoriesModule,
    ProductsModule,
    PromoCodesModule,
    InventoryModule,
    StockMovementsModule,
    StockCountsModule,
    StockTransfersModule,
    PurchasingModule,
    StatisticsModule,
    CustomersModule,
    SalesOrdersModule,
    SalesOrderItemsModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes('*');
  }
}
