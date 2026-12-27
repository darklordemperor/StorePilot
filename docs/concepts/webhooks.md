# How can a receiver recognize a delivery?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

An external stock system needs to check who sent an update. The API signs the serialized body and sends a signature header.

```mermaid
flowchart TD
    A["Serialize payload"] --> B["Sign body"] --> C["Record attempt"]
```

## Follow the implementation

[webhooks.service.ts · L258–267](../../nestbackend/src/webhooks/webhooks.service.ts#L258-L267)

```ts
      data: payload,
    });
    const signature = signWebhookPayload(endpoint.secret, body);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-StorePilot-Event': event,
      'X-StorePilot-Signature': signature,
    };
    if (
      endpoint.previousSecret &&
```

Delivery history records attempts separately from the retail transaction. A remote timeout can occur after the receiver accepted the event.

[webhooks.service.ts · L291–302](../../nestbackend/src/webhooks/webhooks.service.ts#L291-L302)

```ts
      data: {
        webhookEndpointId: endpoint.id,
        event,
        payload: payload as Prisma.InputJsonValue,
        statusCode,
        responseBody,
        success,
        attempts,
      },
    });
  }
}
```

## Check the outcome

Inspect header names and recorded outcome without exposing payloads or signing material. Confirm receiver state before retrying because authenticity alone cannot prevent duplicate work.

Related · [Where did old delivery history go?](retention.md)

---

Previous · [What happens if a worker crashes?](workers.md) · Next · [Why did the owner miss an email?](digest.md)
