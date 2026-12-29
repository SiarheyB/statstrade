export const READ_BATCH_SIZE = 100;

export function readBatchIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > READ_BATCH_SIZE) return null;
  if (!value.every((id) => typeof id === "string" && id.length > 0 && id.length <= 128)) return null;
  return [...new Set<string>(value)];
}
