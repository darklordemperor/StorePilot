import { ProtectedRoute } from "@/components/protected-route";
import { SalesReceipt } from "./sales-receipt";

export default async function SalesReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <ProtectedRoute>
      <SalesReceipt id={id} />
    </ProtectedRoute>
  );
}
