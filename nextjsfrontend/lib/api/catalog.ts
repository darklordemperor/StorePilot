import { request, toQueryString } from "./client";
import type { ProductQuery } from "./queries.types";
import type {
  Store,
  Branch,
  Category,
  Product,
  ImportProductsInput,
  ImportProductsResult,
  CreateProductInput,
  UpdateProductInput,
  CreateBranchInput,
  UpdateBranchInput,
  SellableProduct,
  ProductPriceHistoryEntry,
} from "./catalog.types";

export const catalogApi = {
  products(accessToken: string, query?: ProductQuery, signal?: AbortSignal) {
    return request<Product[]>(`/products${toQueryString(query)}`, { accessToken, signal });
  },
  categories(accessToken: string) {
    return request<Category[]>("/categories", { accessToken });
  },
  createCategory(accessToken: string, input: { name: string; description?: string; storeId: string }) {
    return request<Category>("/categories", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateCategory(accessToken: string, id: string, input: { name: string }) {
    return request<Category>(`/categories/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  deleteCategory(accessToken: string, id: string) {
    return request<Category>(`/categories/${id}`, { method: "DELETE", accessToken });
  },
  importProducts(accessToken: string, input: ImportProductsInput) {
    return request<ImportProductsResult>("/products/import", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  stores(accessToken: string) {
    return request<Store[]>("/stores", { accessToken });
  },
  updateStore(
    accessToken: string,
    id: string,
    input: Partial<Pick<Store, "name" | "code" | "description" | "currency" | "timezone">> & {
      pointsEarnAmount?: number;
      pointValue?: number;
      taxRate?: number;
      taxInclusive?: boolean;
    },
  ) {
    return request<Store>(`/stores/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  branches(accessToken: string) {
    return request<Branch[]>("/branches", { accessToken });
  },
  createProduct(accessToken: string, input: CreateProductInput) {
    return request<Product>("/products", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateProduct(accessToken: string, id: string, input: UpdateProductInput) {
    return request<Product>(`/products/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  uploadProductImage(accessToken: string, id: string, dataUrl: string) {
    return request<Product>(`/products/${id}/image`, {
      method: "POST",
      accessToken,
      body: JSON.stringify({ dataUrl }),
    });
  },
  bulkUpdateProductPrice(
    accessToken: string,
    input: {
      storeId: string;
      categoryId?: string;
      mode: "PERCENTAGE" | "FIXED";
      delta: number;
      reason: string;
    },
  ) {
    return request<{ updatedCount: number; skippedCount: number }>("/products/bulk-price", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  archiveProduct(accessToken: string, id: string) {
    return request<Product>(`/products/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  restoreProduct(accessToken: string, id: string) {
    return request<Product>(`/products/${id}/restore`, { method: "PATCH", accessToken });
  },
  createBranch(accessToken: string, input: CreateBranchInput) {
    return request<Branch>("/branches", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateBranch(accessToken: string, id: string, input: UpdateBranchInput) {
    return request<Branch>(`/branches/${id}`, { method: "PATCH", accessToken, body: JSON.stringify(input) });
  },
  restoreBranch(accessToken: string, id: string) {
    return request<Branch>(`/branches/${id}/restore`, { method: "PATCH", accessToken });
  },
  archiveBranch(accessToken: string, id: string) {
    return request<Branch>(`/branches/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  sellableProducts(
    accessToken: string,
    query: { storeId: string; branchId?: string; search?: string; limit?: number; ids?: string[] },
  ) {
    const params = new URLSearchParams({ storeId: query.storeId });
    if (query.branchId) params.set("branchId", query.branchId);
    if (query.search) params.set("search", query.search);
    if (query.limit) params.set("limit", String(query.limit));
    if (query.ids) params.set("ids", query.ids.join(","));
    return request<{ items: SellableProduct[]; hasMore: boolean }>(`/products/sellable?${params}`, {
      accessToken,
      cacheRead: false,
    });
  },
  async sellableProductsById(
    accessToken: string,
    { ids, ...scope }: { storeId: string; branchId?: string; ids: string[] },
  ) {
    const groups = Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) =>
      ids.slice(index * 50, index * 50 + 50),
    );
    const pages = await Promise.all(
      groups.map((group) => catalogApi.sellableProducts(accessToken, { ...scope, ids: group })),
    );
    return pages.flatMap((page) => page.items);
  },
  productPriceHistory(accessToken: string, productId: string) {
    return request<ProductPriceHistoryEntry[]>(`/products/${productId}/price-history`, {
      accessToken,
      cacheRead: false,
    });
  },
};
