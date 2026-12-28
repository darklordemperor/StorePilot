import {
  ValidationPipe,
  type PipeTransform,
  type ArgumentMetadata,
} from '@nestjs/common';
import * as classTransformer from 'class-transformer';
import * as classValidator from 'class-validator';
import { CreateSalesOrderDto } from '../sales-orders/dto/create-sales-order.dto';
import { UpdateDraftItemsDto } from '../sales-orders/dto/update-draft-items.dto';
import {
  CreatePurchaseOrderDto,
  ReceivePurchaseOrderDto,
} from '../purchasing/dto/purchase-order.dto';
import { CreateInventoryStockDto } from '../inventory/dto/create-inventory-stock.dto';
import { UpdateInventoryStockDto } from '../inventory/dto/update-inventory-stock.dto';

const strictWrites = new Set<ArgumentMetadata['metatype']>([
  CreateSalesOrderDto,
  UpdateDraftItemsDto,
  CreatePurchaseOrderDto,
  ReceivePurchaseOrderDto,
  CreateInventoryStockDto,
  UpdateInventoryStockDto,
]);
const options = {
  whitelist: true,
  transform: true,
  validatorPackage: classValidator,
  transformerPackage: classTransformer,
};
const standard = new ValidationPipe(options);
const strict = new ValidationPipe({ ...options, forbidNonWhitelisted: true });

export const apiValidation: PipeTransform = {
  transform(value: unknown, metadata: ArgumentMetadata) {
    const pipe =
      metadata.type === 'body' && strictWrites.has(metadata.metatype)
        ? strict
        : standard;
    return pipe.transform(value, metadata);
  },
};
