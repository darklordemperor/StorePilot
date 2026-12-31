import { request, toQueryString } from "./client";
import type { PaginationQuery, CustomerDirectoryQuery } from "./queries.types";
import type {
  Customer,
  CustomerDirectory,
  CustomerPurchaseHistory,
  CustomerSegmentInput,
  CustomerSegment,
  CreateCustomerInput,
  UpdateCustomerInput,
  CustomerPointEntry,
  CustomerPointsSummary,
  ImportCustomersInput,
  ImportCustomersResult,
  CrmReport,
  CrmProfile,
  Offer,
  OfferPreview,
  CampaignResult,
  Benefits,
} from "./customers.types";

export const customersApi = {
  customers(accessToken: string, query?: PaginationQuery, signal?: AbortSignal) {
    return request<Customer[]>(`/customers${toQueryString(query)}`, { accessToken, signal });
  },
  customerDirectory(accessToken: string, query?: CustomerDirectoryQuery) {
    return request<CustomerDirectory>(`/customers/directory${toQueryString(query)}`, { accessToken });
  },
  customerPurchases(accessToken: string, id: string, query?: PaginationQuery) {
    return request<CustomerPurchaseHistory>(`/customers/${id}/purchases${toQueryString(query)}`, {
      accessToken,
      cacheRead: false,
    });
  },
  customerSegments(accessToken: string, query?: PaginationQuery) {
    return request<CustomerSegment[]>(`/customers/segments${toQueryString(query)}`, { accessToken });
  },
  saveCustomerSegment(accessToken: string, input: CustomerSegmentInput, id?: string) {
    return request<CustomerSegment>(id ? `/customers/segments/${id}` : "/customers/segments", {
      accessToken,
      method: id ? "PUT" : "POST",
      body: JSON.stringify(input),
    });
  },
  deleteCustomerSegment(accessToken: string, id: string) {
    return request<CustomerSegment>(`/customers/segments/${id}`, { accessToken, method: "DELETE" });
  },
  saveCrm(accessToken: string, query: string) {
    return request<{ count: number }>("/crm/snapshots?" + query, { accessToken, method: "POST" });
  },
  benefits(accessToken: string, storeId: string, customerId: string) {
    return request<Benefits>("/crm/benefits?" + new URLSearchParams({ storeId, customerId }), {
      accessToken,
      cacheRead: false,
    });
  },
  membership(
    accessToken: string,
    input: { storeId: string; customerId: string } & ({ enabled: boolean } | { expected: number }),
  ) {
    return request<unknown>("/crm/" + ("enabled" in input ? "consent" : "expire"), {
      accessToken,
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  planCampaign(accessToken: string, terms: Offer, quote?: string) {
    return request<OfferPreview>("/crm/" + (quote ? "campaigns" : "preview"), {
      accessToken,
      method: "POST",
      body: JSON.stringify({ ...terms, quote }),
    });
  },
  campaigns(accessToken: string, storeId: string, page: number) {
    return request<{ items: CampaignResult[]; hasNext: boolean }>(
      "/crm/campaigns?" + new URLSearchParams({ storeId, page: String(page), limit: "5" }),
      { accessToken, cacheRead: false },
    );
  },
  crmReport(accessToken: string, query: string) {
    return request<CrmReport>("/crm/report?" + query, { accessToken, cacheRead: false });
  },
  crmProfile(accessToken: string, storeId: string, customerId: string, days: number) {
    const query = new URLSearchParams({ storeId, customerId, days: String(days) });
    return request<CrmProfile>("/crm/profile?" + query, { accessToken, cacheRead: false });
  },
  createCustomer(accessToken: string, input: CreateCustomerInput) {
    return request<Customer>("/customers", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateCustomer(accessToken: string, id: string, input: UpdateCustomerInput) {
    return request<Customer>(`/customers/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  deleteCustomer(accessToken: string, id: string) {
    return request<Customer>(`/customers/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  customerPoints(accessToken: string, id: string) {
    return request<CustomerPointsSummary>(`/customers/${id}/points`, { accessToken, cacheRead: false });
  },
  adjustCustomerPoints(accessToken: string, id: string, input: { points: number; note?: string }) {
    return request<CustomerPointEntry>(`/customers/${id}/points`, {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  importCustomers(accessToken: string, input: ImportCustomersInput) {
    return request<ImportCustomersResult>("/customers/import", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
};
