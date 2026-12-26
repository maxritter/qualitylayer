// Reading unknown YAML and JSON values by their shape. Browser-safe: no imports.

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** The value as a record, or an empty one. */
export function recordOrEmpty(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

export function stringOr<T>(value: unknown, fallback: T): string | T {
  return typeof value === "string" ? value : fallback
}

type ValueOfType = { string: string; number: number }

/** Only the named fields that hold a value of this type, in the order they are named. */
export function fieldsOfType<Type extends keyof ValueOfType, Key extends string>(
  record: Readonly<Record<string, unknown>>,
  type: Type,
  keys: readonly Key[],
): { [K in Key]?: ValueOfType[Type] } {
  return Object.fromEntries(
    keys.filter((key) => typeof record[key] === type).map((key) => [key, record[key]]),
  ) as { [K in Key]?: ValueOfType[Type] }
}

export function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
