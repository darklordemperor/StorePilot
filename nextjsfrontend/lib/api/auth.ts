import { parseAuthUser, parseRegistration, parseSession } from "../auth-response";
import type { AuthResponse, LoginInput, RegisterInput } from "../auth";
import { request, toQueryString } from "./client";
import type { PaginationQuery } from "./queries.types";
import type { AuthSession, TotpSetupResponse } from "./operations.types";

export const authApi = {
  register(input: RegisterInput) {
    return request<unknown>("/auth/register", {
      method: "POST",
      credentials: "include",
      body: JSON.stringify(input),
    }).then(parseRegistration);
  },
  login(input: LoginInput) {
    return request<unknown>("/auth/login", {
      method: "POST",
      credentials: "include",
      body: JSON.stringify(input),
    }).then(parseSession);
  },
  /** The refresh token is in a cookie that scripts cannot read. */
  refresh() {
    return request<unknown>("/auth/refresh", {
      method: "POST",
      credentials: "include",
      body: "{}",
    }).then(parseSession);
  },
  logout() {
    return request<{ success: boolean }>("/auth/logout", {
      method: "POST",
      credentials: "include",
      body: "{}",
    });
  },
  logoutAll(accessToken: string) {
    return request<{ success: boolean }>("/auth/logout-all", {
      method: "POST",
      accessToken,
      credentials: "include",
    });
  },
  confirmEmail(token: string) {
    return request<{ success: true }>("/auth/confirm-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  },
  resendConfirmation(email: string) {
    return request<{ success: true }>("/auth/resend-confirmation", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  },
  forgotPassword(email: string) {
    return request<{ success: true }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  },
  resetPassword(input: { token: string; newPassword: string }) {
    return request<{ success: true }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
  changePassword(accessToken: string, input: { currentPassword: string; newPassword: string }) {
    return request<unknown>("/auth/password", {
      method: "PATCH",
      accessToken,
      credentials: "include",
      body: JSON.stringify(input),
    }).then(parseSession);
  },
  me(accessToken: string) {
    return request<unknown>("/auth/me", { accessToken, cacheRead: false }).then(parseAuthUser);
  },
  updateProfile(accessToken: string, input: { name?: string; avatarUrl?: string | null }) {
    return request<unknown>("/auth/profile", {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    }).then(parseAuthUser);
  },
  uploadAvatar(accessToken: string, dataUrl: string) {
    return request<unknown>("/auth/avatar", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ dataUrl }),
    }).then(parseAuthUser);
  },
  /** One page, or every match without a limit. */
  users(accessToken: string, query?: PaginationQuery) {
    return request<AuthResponse["user"][]>(`/users${toQueryString(query)}`, { accessToken });
  },
  createUser(
    accessToken: string,
    input: {
      email: string;
      password: string;
      name?: string;
      role?: AuthResponse["user"]["role"];
      storeId?: string;
      branchId?: string;
    },
  ) {
    return request<AuthResponse["user"]>("/users", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateUser(accessToken: string, id: string, input: Partial<AuthResponse["user"]> & { password?: string }) {
    return request<AuthResponse["user"]>(`/users/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  deleteUser(accessToken: string, id: string) {
    return request<AuthResponse["user"]>(`/users/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  setupTotp(accessToken: string) {
    return request<TotpSetupResponse>("/auth/2fa/setup", { method: "POST", accessToken });
  },
  enableTotp(accessToken: string, code: string) {
    return request<{ totpEnabled: boolean; recoveryCodes: string[] }>("/auth/2fa/enable", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ code }),
    });
  },
  countRecoveryCodes(accessToken: string) {
    return request<{ remaining: number }>("/auth/2fa/recovery-codes", { accessToken, cacheRead: false });
  },
  replaceRecoveryCodes(accessToken: string, code: string) {
    return request<{ recoveryCodes: string[] }>("/auth/2fa/recovery-codes", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ code }),
    });
  },
  disableTotp(accessToken: string, code: string) {
    return request<{ totpEnabled: boolean }>("/auth/2fa/disable", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ code }),
    });
  },
  sessions(accessToken: string) {
    return request<AuthSession[]>("/auth/sessions", { accessToken, cacheRead: false });
  },
  revokeSession(accessToken: string, id: string) {
    return request<{ message: string }>(`/auth/sessions/${id}`, { method: "DELETE", accessToken });
  },
};
