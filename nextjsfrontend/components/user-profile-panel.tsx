"use client";

import { Camera, Crop, Trash2 } from "lucide-react";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { AvatarCropModal } from "@/components/avatar-crop-modal";
import { Field, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, resolveProductImageUrl } from "@/lib/api";
import type { AuthUser } from "@/lib/auth";
import { clearResourceCache } from "@/lib/use-api-resource";

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export function UserAvatar({
  user,
  size = "sm",
}: {
  user?: Pick<AuthUser, "name" | "email" | "avatarUrl"> | null;
  size?: "sm" | "lg";
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolvedSrc = resolveProductImageUrl(user?.avatarUrl);
  const showImage = Boolean(resolvedSrc) && failedSrc !== resolvedSrc;
  const initial = (user?.name || user?.email || "S").trim().slice(0, 1).toUpperCase();
  const dimensions = size === "lg" ? "h-16 w-16 text-xl rounded-xl" : "h-9 w-9 text-sm rounded-lg";

  if (showImage && resolvedSrc) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={resolvedSrc}
        alt={user?.name ?? user?.email ?? "Profile"}
        onError={() => setFailedSrc(resolvedSrc)}
        className={`${dimensions} shrink-0 border border-ui-border object-cover shadow-ui-control`}
      />
    );
  }

  return (
    <div
      className={`${dimensions} flex shrink-0 items-center justify-center bg-teal-100 font-bold text-teal-800 dark:bg-teal-950 dark:text-teal-200`}
    >
      {initial}
    </div>
  );
}

export function UserProfilePanel({
  embedded = false,
  onSaved,
}: {
  embedded?: boolean;
  onSaved?: () => void;
}) {
  const { auth, updateUser } = useAuth();
  const { t } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [draftName, setDraftName] = useState<string | null>(null);
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [pendingDataUrl, setPendingDataUrl] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [success, setSuccess] = useState("");

  const user = auth?.user;
  const displayName = draftName ?? user?.name ?? "";
  const previewAvatarUrl = removePhoto ? null : pendingDataUrl ?? user?.avatarUrl ?? null;

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      setError(t("avatarTooLarge"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCropSourceUrl(reader.result);
        setError("");
        setSuccess("");
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || saving) return;
    setSaving(true);
    setError("");
    setSuccess("");

    try {
      let latestUser = auth.user;

      if (pendingDataUrl) {
        latestUser = await api.uploadAvatar(auth.accessToken, pendingDataUrl);
      }

      const trimmedName = displayName.trim();
      const shouldUpdateName = trimmedName !== (latestUser.name ?? "");
      const shouldClearAvatar = removePhoto && !pendingDataUrl && Boolean(latestUser.avatarUrl);

      if (shouldUpdateName || shouldClearAvatar) {
        latestUser = await api.updateProfile(auth.accessToken, {
          name: shouldUpdateName ? trimmedName : undefined,
          avatarUrl: shouldClearAvatar ? null : undefined,
        });
      }

      updateUser(latestUser);
      clearResourceCache("/users");
      setDraftName(null);
      setPendingDataUrl(null);
      setRemovePhoto(false);
      setSuccess(t("profileUpdated"));
      onSaved?.();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  const content = (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {error ? <RequestErrorNotice error={error} /> : null}
      {success ? (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-success-surface px-3 py-2 text-xs font-semibold text-success dark:border-emerald-900"
        >
          {success}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <UserAvatar
          user={{
            name: displayName || user?.name || null,
            email: user?.email ?? "",
            avatarUrl: previewAvatarUrl,
          }}
          size="lg"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="text-sm font-semibold text-foreground">{t("profileImage")}</div>
          <p className="text-xs text-foreground-secondary">{t("avatarHint")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground shadow-ui-control transition hover:bg-surface-muted"
            >
              <Camera size={14} aria-hidden="true" />
              {t("uploadAvatar")}
            </button>
            {pendingDataUrl ? (
              <button
                type="button"
                onClick={() => setCropSourceUrl(pendingDataUrl)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground-secondary shadow-ui-control transition hover:bg-surface-muted hover:text-foreground"
              >
                <Crop size={14} aria-hidden="true" />
                {t("cropProfileImage")}
              </button>
            ) : null}
            {previewAvatarUrl ? (
              <button
                type="button"
                onClick={() => {
                  setPendingDataUrl(null);
                  setRemovePhoto(true);
                  setSuccess("");
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rose-200 bg-surface px-3 text-xs font-semibold text-danger shadow-ui-control transition hover:bg-danger-surface dark:border-rose-900"
              >
                <Trash2 size={14} aria-hidden="true" />
                {t("removeAvatar")}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label={t("displayName")}
          placeholder={t("displayName")}
          value={displayName}
          onChange={(e) => {
            setDraftName(e.target.value);
            setSuccess("");
          }}
        />
        <Field
          label={t("email")}
          value={user?.email ?? ""}
          disabled
        />
      </div>

      <div className="flex items-center justify-end gap-2">
        <PageAction type="submit" disabled={saving}>
          {saving ? t("loading") : t("saveProfile")}
        </PageAction>
      </div>
      {cropSourceUrl ? (
        <AvatarCropModal
          sourceUrl={cropSourceUrl}
          onCancel={() => setCropSourceUrl(null)}
          onConfirm={(croppedDataUrl) => {
            setPendingDataUrl(croppedDataUrl);
            setRemovePhoto(false);
            setCropSourceUrl(null);
            setSuccess("");
          }}
        />
      ) : null}
    </form>
  );

  if (embedded) {
    return content;
  }

  return <Section title={t("myProfile")}>{content}</Section>;
}
