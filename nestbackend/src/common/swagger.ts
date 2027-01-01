import type { INestApplication } from '@nestjs/common';
import { SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function setupSwagger(app: INestApplication) {
  const document = JSON.parse(
    readFileSync(resolve(__dirname, '../../../openapi.json'), 'utf8'),
  ) as OpenAPIObject;
  SwaggerModule.setup('api/docs', app, document);
}
