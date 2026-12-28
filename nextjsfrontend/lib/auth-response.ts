import type { AuthResponse, AuthUser } from "./auth";

function invalid(): never {
  throw new TypeError("Invalid authentication response");
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
  return Object.fromEntries(Object.entries(input));
}

function required(value: unknown) {
  if (typeof value !== "string" || !value.trim()) invalid();
  return value;
}

function nullable(value: unknown) {
  if (value === null || typeof value === "string") return value;
  invalid();
}

function optional(value: unknown) {
  return value === undefined ? undefined : nullable(value);
}

export function parseAuthUser(input: unknown): AuthUser {
  const user = record(input);
  const { role, isBanned, totpEnabled } = user;
  if (role !== "OWNER" && role !== "MANAGER" && role !== "STAFF") invalid();
  if (typeof isBanned !== "boolean") invalid();
  if (totpEnabled !== undefined && typeof totpEnabled !== "boolean") invalid();
  const createdAt = required(user.createdAt);
  if (!Number.isFinite(Date.parse(createdAt))) invalid();
  return {
    id: required(user.id),
    email: required(user.email),
    name: nullable(user.name),
    role, isBanned, createdAt,
    avatarUrl: optional(user.avatarUrl),
    storeId: optional(user.storeId),
    branchId: optional(user.branchId),
    totpEnabled,
  };
}

export function parseSession(input: unknown): AuthResponse {
  const payload = record(input);
  return { accessToken: required(payload.accessToken), user: parseAuthUser(payload.user) };
}

export function parseRegistration(input: unknown): AuthResponse | { confirmationRequired: true } {
  return record(input).confirmationRequired === true ? { confirmationRequired: true } : parseSession(input);
}
