import { Activity, ArrowUpRight, PackageCheck, ShoppingCart } from "lucide-react";
import { Badge, DataTable, Section } from "@/components/dashboard-ui";
import { ListSkeleton, TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { usePreferences } from "@/components/app-preferences-provider";
import { api } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

const loadRecentOrders = (token: string) => api.salesOrders(token, { limit: 5 });
const loadAttention = async (token: string) =>
  (await api.stockLevels(token, { view: "attention", limit: 5 })).items;

type Labels = {
  emptyTitle: string;
  emptyDescription: string;
  forbiddenTitle: string;
  forbiddenDescription: string;
  errorTitle: string;
  retryLabel: string;
};

export function OperationsFeed({ labels }: { labels: Labels }) {
  const { t } = usePreferences();
  const orders = useApiResource(loadRecentOrders);
  const attention = useApiResource(loadAttention);
  const recentOrders = orders.data ?? [];
  return (
    <>
      <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_0.8fr]">
        <Section title={t("recentOrders")} aside={<Badge tone="blue">{t("live")}</Badge>}>
          <ResourceState
            skeleton={<TableSkeleton columns={5} />}
            {...labels}
            isLoading={orders.isLoading}
            error={orders.error}
            isEmpty={!recentOrders.length}
            onRetry={orders.reload}
          >
            <DataTable
              columns={[t("order"), t("customer"), t("branch"), t("total"), t("status")]}
              rows={recentOrders.map((order) => [
                <span key="number" className="font-semibold text-foreground">
                  {order.orderNumber}
                </span>,
                order.customer?.name ?? "-",
                order.branch?.name ?? "-",
                formatCurrency(order.totalAmount),
                <Badge key="status" tone={order.status === "COMPLETED" ? "emerald" : "amber"}>
                  {order.status}
                </Badge>,
              ])}
            />
          </ResourceState>
        </Section>

        <Section title={t("operationsFeed")}>
          <ResourceState
            skeleton={<ListSkeleton />}
            {...labels}
            isLoading={orders.isLoading}
            error={orders.error}
            isEmpty={!recentOrders.length}
            onRetry={orders.reload}
          >
            <div className="space-y-4">
              {recentOrders.slice(0, 4).map((order, index) => (
                <div key={order.id} className="flex gap-3">
                  <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-muted text-foreground-secondary">
                    {index === 0 ? (
                      <ShoppingCart size={16} />
                    ) : index === 1 ? (
                      <PackageCheck size={16} />
                    ) : (
                      <Activity size={16} />
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      {order.orderNumber} - {formatCurrency(order.totalAmount)}
                    </div>
                    <div className="mt-1 text-xs text-foreground-secondary">
                      {formatDateTime(order.createdAt)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </ResourceState>
        </Section>
      </div>

      <div className="mt-6">
        <Section
          title={t("productsAttention")}
          aside={<ArrowUpRight size={16} className="text-foreground-muted" />}
        >
          <ResourceState
            skeleton={<TableSkeleton columns={6} />}
            {...labels}
            isLoading={attention.isLoading}
            error={attention.error}
            isEmpty={!attention.data?.length}
            onRetry={attention.reload}
          >
            <DataTable
              columns={[t("sku"), t("product"), t("branch"), t("stock"), t("price"), t("status")]}
              rows={(attention.data ?? []).map((row) => [
                row.sku,
                <span key="name" className="font-semibold text-foreground">
                  {row.product}
                </span>,
                row.branch,
                row.quantity,
                formatCurrency(row.price),
                <Badge key="status" tone={row.isLow ? "amber" : "emerald"}>
                  {row.isLow ? t("reorder") : t("healthy")}
                </Badge>,
              ])}
            />
          </ResourceState>
        </Section>
      </div>
    </>
  );
}
