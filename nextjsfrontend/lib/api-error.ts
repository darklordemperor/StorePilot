import type { components } from "../contracts/storepilot";

type PublicError = components["schemas"]["ApiErrorEnvelope"];

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly path?: string;
  readonly reference?: string;

  constructor(message: string, status: number, code?: string, path?: string, reference?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.path = path;
    this.reference = reference;
  }
}

const statusMessages = new Map<number, import("./i18n").TranslationKey>([
  [400, "apiInvalid"], [422, "apiInvalid"], [401, "apiSignIn"],
  [403, "apiDenied"], [409, "apiConflict"], [429, "apiBusy"],
]);

export function apiMessageKey(error: ApiError) {
  return statusMessages.get(error.status) ?? "apiUnknown";
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** Leave successful bodies available for the caller's JSON or CSV decoder. */
export async function ensureSuccess(response: Response): Promise<void> {
  if (response.ok) return;
  const payload: unknown = await response.json().catch(() => null);
  const data: Partial<Record<keyof PublicError, unknown>> =
    payload !== null && typeof payload === "object" ? Object.fromEntries(Object.entries(payload)) : {};
  const message = Array.isArray(data.message)
    ? data.message.map(text).filter(Boolean).join(", ")
    : text(data.message);
  throw new ApiError(
    response.status >= 500 ? "Request failed" : message || "Request failed",
    response.status,
    text(data.code),
    text(data.path)?.split("?")[0],
    text(response.headers.get("X-Error-Id")),
  );
}
