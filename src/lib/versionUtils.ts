export const DEFAULT_VERSION_DESCRIPTION =
  'Website vừa có bản cập nhật mới. Tải lại trang để trải nghiệm các thay đổi mới nhất.';

export const DEFAULT_VERSION_MESSAGE =
  'Cập nhật giao diện, hiệu năng và sửa lỗi mới.';

export const VERSION_UPDATE_DETECTED_EVENT = 'app-version-update-detected';

const CONVENTIONAL_PREFIX_RE =
  /^(?:(?:feat|fix|perf|refactor|docs|style|test|chore|build|ci|revert|hotfix|release)(?:\([^)]*\))?(?:\s*[&/,+]\s*(?:feat|fix|perf|refactor|docs|style|test|chore|build|ci|revert|hotfix|release)(?:\([^)]*\))?)*)!?\s*:\s*/i;

const MERGE_COMMIT_RE = /^Merge\s+(?:branch|pull\s+request|remote-tracking\s+branch)\b/i;

/**
 * Resolves the active client build hash from build-time Git or Vercel env vars.
 */
export function resolveBuildCommitHash(env: Record<string, string | undefined>): string {
  const candidate =
    env.NEXT_PUBLIC_APP_VERSION_HASH ||
    env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ||
    env.APP_VERSION_HASH ||
    env.VERCEL_GIT_COMMIT_SHA ||
    '';
  const trimmed = candidate.trim();
  return trimmed || 'dev';
}

/**
 * Formats a short hash label without returning empty values.
 */
export function formatShortVersionHash(hash: string | undefined): string {
  const normalized = (hash || '').trim();
  if (!normalized || normalized === 'dev') return 'dev';
  return normalized.substring(0, 7);
}

/**
 * Strips conventional commit / merge noise and normalizes capitalization for user display.
 */
export function formatCommitMessageForUsers(
  rawMessage: string | undefined,
  fallbackMessage: string = DEFAULT_VERSION_MESSAGE
): string {
  const firstLine = (rawMessage || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);

  if (!firstLine || MERGE_COMMIT_RE.test(firstLine)) {
    return fallbackMessage;
  }

  let cleaned = firstLine.replace(CONVENTIONAL_PREFIX_RE, '').trim();
  if (!cleaned) {
    return fallbackMessage;
  }

  // Capitalize the leading character when a lowercase prefix body remains.
  cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);

  if (cleaned.length > 180) {
    return `${cleaned.slice(0, 177).trimEnd()}...`;
  }

  return cleaned;
}

