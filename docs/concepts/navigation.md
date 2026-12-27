# How does a keyboard user find the active screen?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

A cashier moving between screens needs to know the current section. Dashboard navigation labels the region and marks the active page.

```mermaid
flowchart TD
    A["Dashboard navigation"] --> B["Current page"] --> C["Return focus"]
```

## Follow the implementation

[dashboard-shell.tsx · L194–205](../../nextjsfrontend/components/dashboard-shell.tsx#L194-L205)

```tsx
          <nav aria-label={t("dashboardNavigation")} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-5">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`group flex h-11 items-center gap-3 rounded-lg px-3 text-sm transition ${
                    active
```

Closing order details tries to restore focus to the corresponding link. The queue search provides a fallback when that row is gone.

[page.tsx · L65–73](../../nextjsfrontend/app/dashboard/sales-orders/page.tsx#L65-L73)

```tsx
  function focusOrder(id: string) {
    (document.getElementById(`order-link-${id}`) ?? queueSearch.current)?.focus();
  }

  function closeDetails() {
    if (!selectedOrder) return;
    setSelectedOrder(null);
    focusOrder(selectedOrder.id);
  }
```

## Check the outcome

Inspect aria-current and the focus fallback. On a disposable register tab through the queue and close details. Static markup alone cannot establish screen-reader usability.

Related · [Why does a busy terminal get HTTP 429?](throttling.md)

---

Previous · [Why did a customer disappear on page two?](pagination.md) · Next · [Can an old response replace the next screen?](resource-state.md)
