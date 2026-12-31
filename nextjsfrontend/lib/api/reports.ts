import { request } from "./client";
import type {
  StatisticsQuery,
  BranchPerformanceQuery,
  ForecastQuery,
  ForecastReport,
  SalesTrends,
  ExecutiveSummary,
  OperationalAlerts,
  BranchPerformanceResponse,
  TaxReport,
  StaffPerformanceResponse,
  StatisticsResponse,
} from "./reports.types";

export const reportsApi = {
  operationalAlerts(accessToken: string, storeId?: string) {
    const query = storeId ? `?storeId=${encodeURIComponent(storeId)}` : "";
    return request<OperationalAlerts>(`/statistics/alerts${query}`, { accessToken });
  },
  executiveSummary(accessToken: string, storeId?: string) {
    const query = storeId ? `?storeId=${encodeURIComponent(storeId)}` : "";
    return request<ExecutiveSummary>(`/statistics/executive-summary${query}`, { accessToken });
  },
  forecast(accessToken: string, input: ForecastQuery) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) params.set(key, String(value));
    }
    return request<ForecastReport>(`/statistics/forecast?${params}`, { accessToken, cacheRead: false });
  },
  salesTrends(accessToken: string, input: Required<BranchPerformanceQuery>) {
    const params = new URLSearchParams(input);
    return request<SalesTrends>(`/statistics/sales-trends?${params}`, { accessToken });
  },
  branchPerformance(accessToken: string, input: BranchPerformanceQuery) {
    const params = new URLSearchParams({ startDate: input.startDate, endDate: input.endDate });
    if (input.storeId) params.set("storeId", input.storeId);
    return request<BranchPerformanceResponse>(`/statistics/branch-performance?${params.toString()}`, {
      accessToken,
      cacheRead: false,
    });
  },
  taxReport(accessToken: string, { year, storeId }: { year: number; storeId?: string }) {
    const params = new URLSearchParams({ year: String(year) });
    if (storeId) params.set("storeId", storeId);
    return request<TaxReport>(`/statistics/tax-report?${params}`, { accessToken });
  },
  statistics(accessToken: string, input: StatisticsQuery) {
    const params = new URLSearchParams();
    params.set("period", input.period);
    if (input.month) params.set("month", String(input.month));
    if (input.year) params.set("year", String(input.year));

    return request<StatisticsResponse>(`/statistics?${params.toString()}`, {
      accessToken,
    });
  },
  staffPerformance(
    accessToken: string,
    query?: { storeId?: string; commissionRate?: number; startDate?: string; endDate?: string },
  ) {
    const params = new URLSearchParams();
    if (query?.storeId) params.set("storeId", query.storeId);
    if (query?.commissionRate !== undefined) params.set("commissionRate", String(query.commissionRate));
    if (query?.startDate) params.set("startDate", query.startDate);
    if (query?.endDate) params.set("endDate", query.endDate);
    const qs = params.toString();
    return request<StaffPerformanceResponse>(`/statistics/staff-performance${qs ? `?${qs}` : ""}`, {
      accessToken,
      cacheRead: false,
    });
  },
};
