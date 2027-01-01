# DOC-04 · Prisma relationship index

[Architecture guide](README.md#doc-04--database-relationships) · [Prisma schema](../../nestbackend/prisma/schema.prisma)

This snapshot covers all 59 models and 105 owning relations. Read each arrow from a local foreign key to its referenced field. A question mark marks a nullable relation. A dash means the model owns no foreign key. Other models may still reference it. For delete behavior, unique indexes and inverse fields, open the schema.

Example: a StockMovement requires a product and branch. Its salesOrderId can be null because receipts and stock counts can also change quantities. To inspect one sale, start at SalesOrder, then look up SalesOrderItem and StockMovement by salesOrderId.

| Model | Primary key | Foreign keys |
| --- | --- | --- |
| ActivityEvent | id | — |
| ApiKey | id | storeId → Store.id |
| BackgroundJob | id | — |
| Branch | id | storeId → Store.id |
| BusinessStatistic | id | storeId? → Store.id |
| CashShift | id | branchId → Branch.id<br>openedById? → User.id<br>closedById? → User.id<br>reviewedById? → User.id |
| CashShiftMovement | id | cashShiftId → CashShift.id<br>userId? → User.id |
| Category | id | storeId → Store.id |
| CrmCampaign | id | storeId → Store.id |
| CrmMember | campaignId, customerId | campaignId → CrmCampaign.id<br>customerId → Customer.id |
| CurrencyRate | id | — |
| Customer | id | storeId → Store.id |
| CustomerPointEntry | id | customerId → Customer.id<br>salesOrderId? → SalesOrder.id |
| CustomerSegment | id | storeId → Store.id |
| CustomerSegmentSnapshot | customerId, until, policy | customerId → Customer.id |
| DailyDigestConfig | id | storeId → Store.id |
| DailyDigestLog | id | storeId? → Store.id |
| DomainEvent | id | — |
| EventInbox | consumer, event | event → DomainEvent.id |
| EventTotal | kind | — |
| Expense | id | storeId → Store.id<br>branchId? → Branch.id<br>recordedById? → User.id |
| FinanceFinding | id | storeId → Store.id |
| FinanceReview | id | findingId → FinanceFinding.id |
| FinanceScan | storeId | storeId → Store.id |
| GiftCard | id | storeId → Store.id<br>customerId? → Customer.id |
| GiftCardTransaction | id | giftCardId → GiftCard.id<br>salesOrderId? → SalesOrder.id |
| HeldCart | id | storeId → Store.id<br>branchId → Branch.id<br>createdById? → User.id |
| InventoryReorderRule | productId, branchId | productId → Product.id<br>branchId → Branch.id |
| InventoryStock | id | productId → Product.id<br>branchId → Branch.id |
| JobAttempt | lease | jobId → BackgroundJob.id |
| JobEffect | jobId | jobId → BackgroundJob.id |
| MutationReceipt | scope | — |
| PasswordResetToken | userId | userId → User.id |
| Product | id | storeId → Store.id<br>categoryId? → Category.id<br>preferredSupplierId? → Supplier.id<br>parentProductId? → Product.id |
| ProductBundleItem | id | bundleProductId → Product.id<br>componentProductId → Product.id |
| ProductPriceHistory | id | productId → Product.id<br>actorId? → User.id |
| PromoCode | id | storeId → Store.id |
| PurchaseOrder | id | branchId → Branch.id<br>supplierId → Supplier.id<br>orderedById? → User.id<br>cancelledById? → User.id |
| PurchaseOrderLine | purchaseOrderId, productId | purchaseOrderId → PurchaseOrder.id<br>productId → Product.id |
| PurchaseReceipt | id | purchaseOrderId → PurchaseOrder.id<br>receivedById? → User.id |
| PurchaseReceiptLine | purchaseReceiptId, productId | purchaseReceiptId → PurchaseReceipt.id<br>productId → Product.id |
| RefreshToken | id | userId → User.id |
| SalesOrder | id | storeId → Store.id<br>branchId → Branch.id<br>customerId? → Customer.id<br>userId? → User.id<br>promoCodeId? → PromoCode.id<br>giftCardId? → GiftCard.id |
| SalesOrderItem | id | salesOrderId → SalesOrder.id<br>productId → Product.id |
| SalesOrderPayment | id | salesOrderId → SalesOrder.id |
| SalesRefund | id | salesOrderId? → SalesOrder.id<br>branchId → Branch.id<br>userId? → User.id |
| SalesRefundLine | id | salesRefundId → SalesRefund.id<br>salesOrderItemId? → SalesOrderItem.id<br>productId → Product.id |
| SignInAttempt | emailHash | — |
| StockCount | id | branchId → Branch.id<br>openedById? → User.id<br>submittedById? → User.id<br>reviewedById? → User.id |
| StockCountLine | stockCountId, productId | stockCountId → StockCount.id<br>productId → Product.id |
| StockMovement | id | productId → Product.id<br>branchId → Branch.id<br>userId? → User.id<br>salesOrderId? → SalesOrder.id<br>salesRefundId? → SalesRefund.id<br>stockTransferId? → StockTransfer.id<br>purchaseReceiptId? → PurchaseReceipt.id<br>stockCountId? → StockCount.id<br>supplierId? → Supplier.id |
| StockTransfer | id | sourceBranchId → Branch.id<br>destinationBranchId → Branch.id<br>requestedById? → User.id<br>approvedById? → User.id<br>receivedById? → User.id<br>cancelledById? → User.id |
| StockTransferLine | stockTransferId, productId | stockTransferId → StockTransfer.id<br>productId → Product.id |
| Store | id | — |
| Supplier | id | storeId → Store.id |
| SupplyApproval | storeId, requestId | storeId → Store.id |
| User | id | storeId? → Store.id<br>branchId? → Branch.id |
| WebhookDelivery | id | webhookEndpointId → WebhookEndpoint.id |
| WebhookEndpoint | id | storeId → Store.id |
