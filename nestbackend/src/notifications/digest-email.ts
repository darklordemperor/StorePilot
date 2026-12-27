import type { EmailMessage } from './smtp-client';

interface DigestEmailInput {
  storeName: string;
  currency: string;
  timezone: string;
  generatedAt: string;
  summary: { netSales: unknown; netProfit: unknown };
  alerts: {
    total: number;
    lowStockCount: number;
    pendingTransfers: number;
    pendingStockCounts: number;
    cashVarianceShifts: number;
  };
}

/** Thai first, then English, like the dashboard's language order. */
export function buildDigestEmail(
  to: string[],
  digest: DigestEmailInput,
): EmailMessage {
  const money = (value: unknown) =>
    `${Number(value).toFixed(2)} ${digest.currency}`;
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: digest.timezone,
    dateStyle: 'short',
  }).format(new Date(digest.generatedAt));
  const { summary, alerts } = digest;
  return {
    to,
    subject: `StorePilot: สรุปร้าน ${digest.storeName} ${date}`,
    text: [
      `${digest.storeName} (${date})`,
      '',
      `ยอดขายสุทธิ (ไม่รวมภาษี) / Net sales (excl. tax): ${money(summary.netSales)}`,
      `กำไรสุทธิ / Net profit: ${money(summary.netProfit)}`,
      '',
      `รายการที่ต้องตรวจสอบ / Alerts: ${alerts.total}`,
      `- สินค้าใกล้หมด / Low stock: ${alerts.lowStockCount}`,
      `- รอโอนสินค้า / Pending transfers: ${alerts.pendingTransfers}`,
      `- รอตรวจนับสต็อก / Pending stock counts: ${alerts.pendingStockCounts}`,
      `- กะที่เงินสดไม่ตรง / Cash variance shifts: ${alerts.cashVarianceShifts}`,
      '',
    ].join('\n'),
  };
}
