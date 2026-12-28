// The last definition of a factory that could be read. A mistake in factory.yaml leaves nothing to draw,
// so the drawing and the panel keep showing this one beside the mistake.
import type { FactoryDiagnostic, FactorySpec } from "../../../factory-contracts.ts"

const KEY = "qualitylayer-factory-last-valid"
const held = new Map<string, FactorySpec>()

export function keepValid(factory: string, spec: FactorySpec): void {
  if (!spec.valid || spec.builtIn || held.get(factory) === spec) return
  held.set(factory, spec)
  try {
    sessionStorage.setItem(`${KEY}:${factory}`, JSON.stringify(spec))
  } catch {
    // Without storage it lasts until the page is loaded again.
  }
}

function kept(factory: string): FactorySpec | undefined {
  const known = held.get(factory)
  if (known) return known
  try {
    const stored = sessionStorage.getItem(`${KEY}:${factory}`)
    return stored ? (JSON.parse(stored) as FactorySpec) : undefined
  } catch {
    return undefined
  }
}

/** The definition itself while it is valid, else the last one that was. */
export const validSpec = (factory: string, spec: FactorySpec): FactorySpec =>
  spec.valid ? spec : (kept(factory) ?? spec)

/** The first mistake of a definition: its words with the line, and where to look. */
export function mistake({
  valid,
  diagnostics,
}: FactorySpec): { words: string; at: string; line?: number } | null {
  if (valid) return null
  const first = diagnostics.find((each: FactoryDiagnostic) => each.severity === "error")
  if (!first) return { words: "factory.yaml has a mistake", at: "the YAML" }
  if (!first.line) return { words: first.message, at: "the YAML" }
  // The parser ends its sentence with the place, which stands in front of it here.
  const words = first.message.replace(/ at line \d+, column \d+:?$/, "")
  return { words: `Line ${first.line}: ${words}`, at: `line ${first.line}`, line: first.line }
}
