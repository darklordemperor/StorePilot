import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
require('reflect-metadata');
const { DocumentBuilder, SwaggerModule } = require('@nestjs/swagger');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/src/app.module.js');
const { PrismaService } = require('../dist/src/prisma/prisma.service.js');

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const checkOnly = process.argv.includes('--check');
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'storepilot-openapi-gen';
  process.env.DATABASE_URL =
    process.env.DATABASE_URL ||
    'postgresql://storepilot:storepilot@localhost:5433/storepilot?schema=public';

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(PrismaService)
    .useValue({
      onModuleInit: () => undefined,
      onModuleDestroy: () => undefined,
    })
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  await app.init();

  const config = new DocumentBuilder()
    .setTitle('StorePilot API')
    .setDescription('StorePilot backend API documentation')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  const serialized = `${JSON.stringify(document, null, 2)}\n`;
  const target = join(__dirname, '..', 'openapi.json');

  await app.close();

  if (checkOnly) {
    const existing = readFileSync(target, 'utf8');
    if (existing !== serialized) {
      console.error(
        'nestbackend/openapi.json is out of date. Run `npm run openapi:export` and commit the updated file.',
      );
      process.exit(1);
    }
    console.log('OpenAPI schema is up to date.');
  } else {
    writeFileSync(target, serialized, 'utf8');
    console.log(`Exported OpenAPI schema to ${target}`);
  }
}

void main();
