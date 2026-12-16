export type PlatformOs = "macos" | "windows" | "linux" | "unknown";

type NavigatorWithUserAgentData = Navigator & {
  userAgentData?: {
    platform?: string;
  };
};

export function detectPlatformOs(
  userAgentDataPlatform?: string | null,
  platform?: string | null,
  userAgent?: string | null,
): PlatformOs {
  const candidates = [userAgentDataPlatform, platform, userAgent]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.toLowerCase());

  for (const candidate of candidates) {
    if (
      candidate.includes("mac") ||
      candidate.includes("darwin")
    ) {
      return "macos";
    }
    if (candidate.includes("win")) {
      return "windows";
    }
    if (
      candidate.includes("linux") ||
      candidate.includes("x11") ||
      candidate.includes("cros")
    ) {
      return "linux";
    }
  }

  return "unknown";
}

export function readClientPlatformOs(): PlatformOs {
  if (typeof navigator === "undefined") {
    return "unknown";
  }

  const nav = navigator as NavigatorWithUserAgentData;
  return detectPlatformOs(nav.userAgentData?.platform, nav.platform, nav.userAgent);
}

export function getServerPlatformOs(): PlatformOs {
  return "unknown";
}

export function subscribePlatformOs(): () => void {
  return () => {};
}

export function formatPrimaryShortcut(key: string, os: PlatformOs): string {
  return os === "macos" ? `⌘${key}` : `Ctrl+${key}`;
}

export function formatShortcutHint(
  template: string,
  key: string,
  os: PlatformOs,
): string {
  return template.replace("{shortcut}", formatPrimaryShortcut(key, os));
}
