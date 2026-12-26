import { trimEndCharacters } from "./text-boundaries.ts"

/** Words as a name for a file, a folder or an address: their a–z and 0–9 runs in lower case, joined by single dashes, cut to `max`. */
export function dashedName(text: string, max = Number.POSITIVE_INFINITY): string {
  const runs = text.toLowerCase().match(/[a-z0-9]+/g) ?? []
  return trimEndCharacters(runs.join("-").slice(0, max), "-")
}
