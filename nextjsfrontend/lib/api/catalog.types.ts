import type { operations } from "../../contracts/storepilot";
import type { JsonResult } from "./contract-client";
import type { components } from "../../contracts/storepilot";

export type Store = {
  id: string;
  name: string;
  code: string | null;
  description?: string | null;
  currency?: string;
  timezone?: string;
  /** Money spent for each point earned. Zero turns earning off. */
  pointsEarnAmount?: string;
  /** Money that one point takes off an order. */
  pointValue?: string;
  /** Tax percentage that new orders start with. */
  taxRate?: string;
  /** Product prices already contain the tax. */
  taxInclusive?: boolean;
  branches?: Branch[];
  createdAt: string;
};

export type Branch = {
  id: string;
  name: string;
  code: string | null;
  address: string | null;
  archivedAt: string | null;
  storeId: string;
  store?: Store;
  createdAt: string;
};

export type Category = {
  id: string;
  name: string;
  description?: string | null;
  storeId?: string;
};

export type Product = {
  id: string;
  name: string;
  sku: string;
  barcode?: string | null;
  imageUrl?: string | null;
  preferredSupplierId?: string | null;
  description: string | null;
  price: string | number;
  cost: string | number;
  isActive: boolean;
  archivedAt: string | null;
  parentProductId?: string | null;
  variantAttributes?: Record<string, string> | null;
  isBundle?: boolean;
  storeId: string;
  categoryId: string | null;
  store?: Pick<Store, "id" | "name" | "code">;
  category?: Pick<Category, "id" | "name"> | null;
  /** The total of all branches, in lists. */
  stock?: number;
  createdAt: string;
};

export type ImportProductRowInput = components["schemas"]["ImportProductRowDto"];
export type ImportProductsInput = components["schemas"]["ImportProductsDto"];
export type ImportProductsResult = JsonResult<operations["ProductsController_importCatalog"]>;

export type CreateProductInput = {
  name: string;
  sku: string;
  barcode?: string;
  imageUrl?: string;
  preferredSupplierId?: string;
  price: number;
  cost?: number;
  storeId: string;
  categoryId?: string;
  isActive?: boolean;
  parentProductId?: string;
  variantAttributes?: Record<string, string>;
  isBundle?: boolean;
  bundleComponents?: Array<{ componentProductId: string; quantity: number }>;
};

export type UpdateProductInput = Partial<
  Pick<
    CreateProductInput,
    | "name"
    | "sku"
    | "barcode"
    | "imageUrl"
    | "preferredSupplierId"
    | "categoryId"
    | "price"
    | "cost"
    | "parentProductId"
    | "variantAttributes"
    | "isBundle"
    | "bundleComponents"
  >
> & { priceChangeReason?: string };

export type CreateBranchInput = {
  name: string;
  code?: string;
  address?: string;
  storeId: string;
};

/** Null clears a field. */
export type UpdateBranchInput = { name: string; code: string | null; address: string | null };

export type SellableProduct = {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  price: string;
  storeId: string;
  quantity: number | null;
};

export type ProductPriceHistoryEntry = JsonResult<operations["ProductsController_priceHistory"]>[number];
