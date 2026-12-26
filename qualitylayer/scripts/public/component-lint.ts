// What every open-component lint shares: the folder under lint, its parsed files and their errors.

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** One component folder under lint: its files by catalog path, and where its errors go. */
export type Lint = { dir: string; byPath: ReadonlyMap<string, string>; errors: string[] }

/** The parsed example.json, when the component has a readable one. */
export type Example = { data: unknown } | null

export function recordOf(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null
}

export function parseYamlSafe(text: string, path: string, errors: string[]): unknown {
  try {
    return Bun.YAML.parse(text)
  } catch (cause) {
    errors.push(
      `${path}: YAML parse error: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
    return null
  }
}

/** The file's JSON, or null with an error when it does not parse. */
export function parseJsonSafe(
  text: string,
  path: string,
  errors: string[],
): { data: unknown } | null {
  try {
    return { data: JSON.parse(text) as unknown }
  } catch {
    errors.push(`${path}: invalid JSON`)
    return null
  }
}
