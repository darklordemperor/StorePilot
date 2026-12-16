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
  refreshToken: string;
  user: AuthUser;
};

export type LoginInput = {
  email: string;
  password: string;
  totpCode?: string;
};

export type RegisterInput = LoginInput & {
  name?: string;

};

export type AuthState = {
  accessToken: string;
  refreshToken?: string;
  user: AuthUser;
};
