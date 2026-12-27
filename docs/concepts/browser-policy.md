# Why might the browser block an API connection?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

A new deployment can load the page but fail to connect to the intended API. The Next.js proxy passes a per-request script nonce and builds a policy from the configured API address.

```mermaid
flowchart TD
    A["Page request"] --> B["Per-request nonce"] --> C["Browser policy"]
```

## Follow the implementation

[proxy.ts · L5–16](../../nextjsfrontend/proxy.ts#L5-L16)

```ts
export function proxy(request: NextRequest) {
  const policy = contentSecurityPolicy({
    nonce: Buffer.from(crypto.randomUUID()).toString("base64"),
    apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api",
    isDevelopment: process.env.NODE_ENV === "development",
  });
  // Next.js reads the nonce from the request and puts it on its own scripts.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
```

The connection directive allows the API origin and the current site. Development adds WebSocket access. Server CORS checks are independent.

[content-security-policy.ts · L6–17](../../nextjsfrontend/lib/content-security-policy.ts#L6-L17)

```ts
  // A path such as /api is on this site, which 'self' already covers.
  const api = apiUrl.startsWith("/") ? "" : ` ${new URL(apiUrl).origin}`;
  return [
    "default-src 'self'",
    // React uses eval for its error details in development only.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    // Pages use style attributes, which cannot carry a nonce.
    "style-src 'self' 'unsafe-inline'",
    // Product pictures may be on any https site.
    `img-src 'self' blob: data: https:${api}`,
    `connect-src 'self'${api}${isDevelopment ? " ws:" : ""}`,
    "font-src 'self'",
```

## Check the outcome

Run npm.cmd run test:frontend and inspect the contentSecurityPolicy case. A passing string assertion still requires checking the delivered header on a deployed page.

Related · [Can two registers resume one basket?](held-carts.md)

---

Previous · [Can an owner lock themselves out through user management?](administration.md) · Next · [Will a preview create duplicate products?](catalog.md)
