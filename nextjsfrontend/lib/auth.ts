import type { components } from "../contracts/storepilot";

export type Role = "OWNER" | "MANAGER" | "STAFF";

export type AuthUser = {
  id: string;
  email: string;
  name: string | null;
  avatarUrl?: string | null;
  totpEnabled?: boolean;
  role: Role;
  isBanned: boolean;
  storeId?: string | null;
  branchId?: string | null;
  createdAt: string;
};

export type AuthResponse = {
  accessToken: string;
  user: AuthUser;
};

export type LoginInput = components["schemas"]["LoginDto"];
export type RegisterInput = components["schemas"]["RegisterDto"];

export type AuthState = {
  accessToken: string;
  user: AuthUser;
};
