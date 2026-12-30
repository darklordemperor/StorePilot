import { installDrain } from './common/scale/drain';
import { startTracing } from './metrics/tracing';
import { RequestBudget } from './common/scale/resilience';
import { PrismaService } from './prisma/prisma.service';
import { CacheService } from './common/scale/cache.service';
import { ReadCacheInterceptor } from './common/scale/read-cache.interceptor';
import { NestFactory } from '@nestjs/core';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  ExpressAdapter,
  type NestExpressApplication,
} from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { apiValidation } from './common/api-validation';
import {
  json,
  urlencoded,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import {
  API_ERROR_ID_HEADER,
  ApiExceptionFilter,
} from './common/filters/api-exception.filter';
import { responseCompressionMiddleware } from './common/middleware/compression.middleware';
import { trustedProxyHops } from './common/user-throttler.guard';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule,
    new ExpressAdapter(),
    {
      bufferLogs: true,
    },
  );
  startTracing();
  app.useLogger(app.get(Logger));

  installDrain(app);
  app.set('trust proxy', trustedProxyHops());
  const parseRum = json({ limit: 256, inflate: false });
  app.use(
    '/api/metrics/rum',
    (req: Request, res: Response, next: NextFunction) => {
      parseRum(req, res, (err?: unknown) => {
        if (!err) return next();
        if (
          typeof err === 'object' &&
          'type' in err &&
          err.type === 'entity.too.large'
        )
          return next(new PayloadTooLargeException());
        next(new BadRequestException('Invalid telemetry body'));
      });
    },
  );
  app.use(json({ limit: '4mb' }));
  app.use(urlencoded({ extended: true, limit: '4mb' }));
  app.use(responseCompressionMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        // The docs page needs its own scripts and inline styles.
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  app.setGlobalPrefix('api');
  app.useGlobalInterceptors(new ReadCacheInterceptor(app.get(CacheService)));
  app.useGlobalGuards(new RequestBudget(app.get(PrismaService).poolLimit));
  app.useGlobalPipes(apiValidation);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableCors({
    origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000',
    credentials: true,
    exposedHeaders: [API_ERROR_ID_HEADER, 'X-Request-Id', 'X-Trace-Id'],
  });

  const swaggerEnabled =
    process.env.ENABLE_SWAGGER === 'true' ||
    (process.env.ENABLE_SWAGGER !== 'false' &&
      process.env.NODE_ENV !== 'production');

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('StorePilot API')
      .setDescription('StorePilot backend API documentation')
      .setVersion('0.1.0')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'api-key')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  await app.listen(process.env.PORT ?? 3001);
}
void bootstrap();
