import * as path from 'path';

/**
 * Converts any absolute or Windows-separated storage/uploads path
 * (e.g. "D:\\Smart OMR...\\backend\\storage\\templates\\foo.png")
 * into a clean web-relative static path ("storage/templates/foo.png").
 */
export function toWebStoragePath(
  rawPath?: string | null,
  fallbackFolder: string = 'storage/templates',
): string | null {
  if (!rawPath) return null;
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized) return null;

  if (/^https?:\/\//i.test(normalized)) {
    return normalized;
  }

  const match = normalized.match(/(?:^|\/)((?:storage|uploads)\/.+)$/i);
  if (match && match[1]) {
    return match[1];
  }

  const base = path.posix.basename(normalized);
  return `${fallbackFolder.replace(/\/+$/, '')}/${base}`;
}

