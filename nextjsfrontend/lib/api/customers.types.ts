import type { Store, Branch, Product } from "./catalog.types";

export type Customer = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  storeId: string;
  store?: Pick<Store, "id" | "name" | "code">;
  createdAt: string;
};

export type CustomerDirectory = {
  items: (Pick<Customer, "id" | "name" | "email" | "phone" | "address" | "storeId"> & {
    storeName: string;
    purchases: number;
    netSpend: string;
  })[];
  total: number;
  purchases: number;
  topCustomer: { name: string; netSpend: string } | null;
};

export type CustomerPurchaseHistory = {
  customer: Pick<Customer, "id" | "name"> & { store: Pick<Store, "name"> };
  total: number;
  purchases: number;
  netSpend: string;
  items: {
    id: string;
    orderNumber: string;
    status: "COMPLETED" | "REFUNDED";
    createdAt: string;
    totalAmount: string;
    refundedAmount: string;
    branch: Pick<Branch, "name">;
    items: {
      id: string;
      quantity: number;
      refundedQuantity: number;
      product: Pick<Product, "name" | "sku">;
    }[];
  }[];
};

export type CustomerSegmentInput = {
  storeId?: string;
  name: string;
  minimumPurchases: number;
  minimumNetSpend: number;
};

export type CustomerSegment = Omit<CustomerSegmentInput, "minimumNetSpend" | "storeId"> & {
  id: string;
  storeId: string;
  minimumNetSpend: string;
  store?: Pick<Store, "name">;
};

export type CreateCustomerInput = {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  storeId: string;
};

/** Null clears a field. */
export type UpdateCustomerInput = {
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
};

export type CustomerPointEntry = {
  id: string;
  customerId: string;
  salesOrderId: string | null;
  type: "EARN" | "REDEEM" | "REVERSAL" | "ADJUSTMENT";
  points: number;
  note: string | null;
  createdAt: string;
};

export type CustomerPointsSummary = {
  customerId: string;
  customerName: string;
  balance: number;
  entries: CustomerPointEntry[];
};

export type ImportCustomerRowInput = {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
};

export type ImportCustomersInput = {
  storeId: string;
  dryRun?: boolean;
  rows: ImportCustomerRowInput[];
};

export type ImportCustomersResult = {
  dryRun: boolean;
  totalRows: number;
  validCount: number;
  errorCount: number;
  createdCount: number;
  errors: Array<{ row: number; name: string; reason: string }>;
};

export type SegmentCode = "ACTIVE" | "CHAMPION" | "AT_RISK" | "DORMANT" | "LAPSED" | "NONE";
export type CrmReport = {
  alternative: { sample: number; mae: string | null; precision: number | null; recall: number | null };
  until: string;
  count: number;
  cohorts: {
    start: string;
    cells: {
      period: string;
      count: number;
      revenue: string;
      retention: number | null;
      revenueRetention: number | null;
    }[];
  }[];
  moves: { from: SegmentCode; to: SegmentCode; count: number }[];
  valueTest: { samples: number; mae: string | null; baselineMae: string | null };
  riskTest: {
    precision: number | null;
    recall: number | null;
    tp: number;
    tn: number;
    fp: number;
    fn: number;
  };
  items: {
    id: string;
    name: string;
    profit: string;
    revenue: string;
    forecast: string | null;
    orders: number;
    activeDays: number;
    path: SegmentCode[];
    risk: {
      idle: number | null;
      cadence: number | null;
      score: number | null;
      band: "LOW" | "HIGH" | "MEDIUM" | "CRITICAL" | "NEW";
    };
  }[];
};
type TopUnits = { name: string; units: number }[];
export type CrmProfile = {
  snapshots: { until: string; policy: string; path: SegmentCode[] }[];
  name: string;
  start: string;
  until: string;
  points: number;
  count: number;
  retained: string;
  profit: string;
  average: string | null;
  per30: number;
  products: TopUnits;
  categories: TopUnits;
  events: { at: string; kind: "sale" | "refund" | "points"; reference: string; value: string }[];
};

export type Offer = {
  storeId: string;
  name: string;
  segment: string;
  startsAt: string;
  endsAt: string;
  budget: number;
  cost: number;
  discount: number;
};
export type OfferPreview = {
  quote: string;
  eligible: number;
  treated: number;
  control: number;
  reserved: string;
};
type Arm = { buyers: number; members: number; conversion: number; profit: string; revenue: string };
export type CampaignResult = {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  metrics: null | {
    treatment: Arm;
    control: Arm;
    revenueLift: string;
    profitLift: string;
    spend: string;
    roi: number | null;
    delta: number;
    low: number;
    high: number;
  };
};
export type Benefits = {
  tier: string;
  balance: number;
  expirable: number;
  redemption: number | null;
  liability: string;
  due: string | null;
  marketingOptIn: boolean;
  offers: { code: string; value: string; startsAt: string; expiresAt: string }[];
  complements: { anchor: string; sku: string; support: number; confidence: number; lift: number }[];
  alternatives: { anchor: string; sku: string; price: string }[];
};
