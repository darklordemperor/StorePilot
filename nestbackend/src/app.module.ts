import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { ActivityModule } from './activity/activity.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UserThrottlerGuard } from './common/user-throttler.guard';
import { AuthModule } from './auth/auth.module';
import { BranchesModule } from './branches/branches.module';
import { CashShiftsModule } from './cash-shifts/cash-shifts.module';
import { CategoriesModule } from './categories/categories.module';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';
import { ScaleModule } from './common/scale/scale.module';
import { CustomersModule } from './customers/customers.module';
import { ExpensesModule } from './expenses/expenses.module';
import { EventsModule } from './events/events.module';
import { FxRatesModule } from './fx-rates/fx-rates.module';
import { GiftCardsModule } from './gift-cards/gift-cards.module';
import { HealthModule } from './health/health.module';
import { HeldCartsModule } from './held-carts/held-carts.module';
import { InventoryModule } from './inventory/inventory.module';
import { MetricsMiddleware } from './metrics/metrics.middleware';
import { MetricsModule } from './metrics/metrics.module';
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
    LoggerModule.forRoot({
      pinoHttp: {
        level:
          process.env.NODE_ENV === 'test'
            ? 'silent'
            : process.env.LOG_LEVEL || 'info',
        genReqId: (req, res) => {
          const incoming = req.headers['x-request-id'];
          const id =
            typeof incoming === 'string' && incoming.trim().length > 0
              ? incoming.trim().slice(0, 64)
              : randomUUID();
          res.setHeader('X-Request-Id', id);
          return id;
        },
        customProps: (req, res) => ({
          requestId: req.id,
          errorId: res.getHeader('x-error-id') ?? undefined,
        }),
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["x-api-key"]',
            'req.body.password',
            'req.body.currentPassword',
            'req.body.newPassword',
            'req.body.refreshToken',
            'req.body.secret',
            'req.body.token',
            'req.body.totpCode',
            'req.body.code',
            'res.headers["set-cookie"]',
          ],
          censor: '[REDACTED]',
        },
        autoLogging: {
          ignore: (req) => req.url?.includes('/events/stream') ?? false,
        },
      },
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: Number(process.env.API_THROTTLE_LIMIT) || 120,
        skipIf: () => process.env.THROTTLE_DISABLED === 'true',
      },
    ]),
    PrismaModule,
    ScaleModule,
    AuthModule,
    ApiKeysModule,
    HealthModule,
    MetricsModule,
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
    HeldCartsModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: UserThrottlerGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware, MetricsMiddleware).forRoutes('*');
  }
}
