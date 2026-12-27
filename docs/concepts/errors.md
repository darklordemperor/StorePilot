# Which reference should support collect?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

When saving fails, capture X-Request-Id with the route and time so support can correlate the request without copying customer data.

```mermaid
flowchart TD
    A["Request ID"] --> B["Exception mapping"] --> C["Error envelope"]
```

## Follow the implementation

[request-logger.middleware.ts · L16–21](../../nestbackend/src/common/middleware/request-logger.middleware.ts#L16-L21)

```ts
    const requestId =
      typeof incomingId === 'string' && incomingId.trim().length > 0
        ? incomingId.trim().slice(0, 64)
        : randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
```

The exception filter builds the public response. X-Error-Id, when present, identifies an error record for the owner lookup.

[api-exception.filter.ts · L49–64](../../nestbackend/src/common/filters/api-exception.filter.ts#L49-L64)

```ts
      statusCode,
      method: request.method,
      route: typeof route === 'string' ? route : null,
      userId: request.user?.userId ?? null,
    });

    response.setHeader(API_ERROR_ID_HEADER, id);
    response.status(statusCode).json({
      statusCode,
      code,
      message:
        responseBody.message ??
        responseBody.error ??
        mappedException.message ??
        'Request failed',
      path: request.originalUrl ?? request.url,
```

## Check the outcome

Compare the response fields with the request header. A request ID alone does not show whether a timed-out sale committed. Inspect order history first.

Related · [Which services are optional?](containers.md)

---

Previous · [Where did old delivery history go?](retention.md) · Next · [What does a slow API warning measure?](alerts.md)
