// A scan that did not run is counted and named as not run, wherever results are summed up: it never
// reads as "nothing found".

import type { ScanResult } from "./scan.ts"

/** The tool is missing, or did not start or finish on any file; a file it could not parse is no such case. */
export const didNotRun = (result: ScanResult): boolean =>
  result.state === "not_checked" &&
  result.notChecked.length >= Math.max(1, result.scanned) &&
  result.notChecked.every((missed) => missed.path === undefined || missed.unrun === true)

export const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

/** "not installed" for a missing tool, else the reason as the scan gave it. */
export function shortReason(reason: string): string {
  return /\bis not installed\b/.test(reason) ? "not installed" : clip(reason.trim(), 60)
}

/** `2 scans not run: not installed`, or null when every scan that was due ran. */
export function scansNotRun(results: readonly ScanResult[]): string | null {
  const missed = results.filter(didNotRun)
  if (missed.length === 0) return null
  const reasons = new Map<string, number>()
  for (const { notChecked } of missed) {
    const reason = shortReason(notChecked[0]?.reason ?? "unknown")
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1)
  }
  const why =
    reasons.size === 1
      ? [...reasons.keys()]
      : [...reasons].map(([reason, times]) => `${times} ${reason}`)
  return `${missed.length} ${missed.length === 1 ? "scan" : "scans"} not run: ${why.join(", ")}`
}

/** The command that puts missing tools in place, for words that say something is not installed. */
export const setupHint = (words: string): string =>
  words.includes("not installed") ? " · run qualitylayer quality setup" : ""

/** `none found`, `2 findings` or `none new, 1 there before`: what was found already is never "none found". */
export function foundWords(results: readonly ScanResult[]): string {
  const found = results.reduce((sum, { findings }) => sum + findings.length, 0)
  const old = results.reduce((sum, { before = [] }) => sum + before.length, 0)
  const words = found === 0 ? "none" : `${found} ${found === 1 ? "finding" : "findings"}`
  if (old === 0) return found === 0 ? "none found" : words
  return `${found === 0 ? "none new" : words}, ${old} there before`
}

/** A deterministic check's security results in a few words. */
export function securityWords(results: readonly ScanResult[]): string {
  const due = results.filter((result) => result.state !== "off")
  if (due.length === 0) return "security off"
  const missed = scansNotRun(due)
  const ran = due.filter((result) => result.state !== "not_needed" && !didNotRun(result))
  const partly = ran.filter((result) => result.notChecked.length > 0).length
  const words = [
    ran.length > 0 || missed === null ? foundWords(due) : "",
    missed ?? "",
    partly > 0 ? `${partly} not fully checked` : "",
  ]
  return `security ${words.filter(Boolean).join(", ")}`
}
