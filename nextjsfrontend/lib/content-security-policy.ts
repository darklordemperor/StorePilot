export function contentSecurityPolicy({ nonce, apiUrl, isDevelopment }: {
  nonce: string;
  apiUrl: string;
  isDevelopment: boolean;
}): string {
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
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
