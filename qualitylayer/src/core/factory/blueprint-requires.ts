// The `^`, `~` or exact version a thin overlay asks of the built-in blueprint it extends.

type Version = readonly [major: number, minor: number, patch: number]

const isVersionNumber = (part: number): boolean => Number.isInteger(part) && part >= 0

function parseSemverTuple(version: string): Version | null {
  const parts = version
    .trim()
    .replace(/^[\^~]/, "")
    .split(".")
  if (parts.length > 3) return null
  const [major = 0, minor = 0, patch = 0] = parts.map(Number)
  return [major, minor, patch].every(isVersionNumber) ? [major, minor, patch] : null
}

function meetsCaret([tMaj, tMin, tPatch]: Version, [rMaj, rMin, rPatch]: Version): boolean {
  if (tMaj !== rMaj) return false
  if (tMin === rMin) return tPatch >= rPatch
  // Below 1.0.0 a new minor version may break.
  return rMaj > 0 && tMin > rMin
}

/** Evaluates `^`, `~`, or exact semver selector against built-in blueprint version (e.g. `1.0.0`). */
export function satisfiesBlueprintRequires(selector: string, version: string): boolean {
  const target = parseSemverTuple(version)
  const req = parseSemverTuple(selector)
  if (!target || !req) return false
  if (selector.startsWith("^")) return meetsCaret(target, req)
  if (selector.startsWith("~")) {
    return target[0] === req[0] && target[1] === req[1] && target[2] >= req[2]
  }
  const exactParts = selector.trim().split(".").length
  return target.slice(0, exactParts).every((part, i) => part === req[i])
}
