/**
 * Validates and extracts the `YYYY-MM-DD` calendar date prefix from an ISO date or timestamp string.
 * Rejects whitespace, malformed formats, and impossible calendar dates (e.g. Feb 30).
 */
export function parseValidIsoDatePrefix(value: string | null | undefined): string | null {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const isoPrefixMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(trimmed);
  if (!isoPrefixMatch) return null;

  const year = Number(isoPrefixMatch[1]);
  const month = Number(isoPrefixMatch[2]);
  const day = Number(isoPrefixMatch[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() + 1 !== month ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return `${isoPrefixMatch[1]}-${isoPrefixMatch[2]}-${isoPrefixMatch[3]}`;
}
