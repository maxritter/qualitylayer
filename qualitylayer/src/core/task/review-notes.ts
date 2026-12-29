// How Review words what the judges found: a headline the person reads at a glance.

import { trimEndCharacters, trimEndWhile } from "../text-boundaries.ts"

const HEADLINE_MAX = 120

function skipBefore(text: string, at: number, characters: RegExp): number {
  while (at > 0 && characters.test(text.charAt(at - 1))) at--
  return at
}

function withoutEvidenceSuffix(text: string): string {
  const separators = /[\s,;and]/u
  let end = skipBefore(text, text.length, separators)
  let cut = text.length
  while (end > 1 && text.charAt(end - 1) === "`") {
    const open = text.lastIndexOf("`", end - 2)
    if (open === -1) break
    const dash = skipBefore(text, open, /\s/u) - 1
    if (dash < open - 1 && text.charAt(dash) === "—") {
      const before = skipBefore(text, dash, /\s/u)
      if (before < dash) cut = before
    }
    end = skipBefore(text, open, separators)
  }
  return text.slice(0, cut)
}

/**
 * The first sentence of a verdict's text, without code, paths or the evidence it cites: the judge
 * opens every finding with one (the judge's phase text asks for it); a text that does
 * not is cut down the same way.
 */
export function headline(text: string): string {
  const body = withoutEvidenceSuffix(text)
    // an aside that is only code: " (`core/gate/revision.ts`)"
    .replace(/(?<!\s)\s*\([^()]*\)/g, (aside) => (aside.includes("`") ? "" : aside))
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim()
  const first = body.split(/(?<=[.!?])\s+(?=[A-Z0-9`"“*(])/u)[0] ?? body
  const phrase = first
    // code reads as its name: `NO_CODE_KINDS = new Set([…])` → NO_CODE_KINDS, `judgeShares(x)` → judgeShares
    .replace(/`([^`]*)`/g, (_, code: string) => code.replace(/^([\w.$]+)\s*(?:=|\().*$/s, "$1"))

  const words = trimEndCharacters(phrase, ".:;,").trim()
  const capital = words.charAt(0).toUpperCase() + words.slice(1)
  if (capital.length <= HEADLINE_MAX) return capital
  const cut = capital.slice(0, HEADLINE_MAX - 1)
  const space = cut.lastIndexOf(" ")
  const whole = space > HEADLINE_MAX / 2 ? cut.slice(0, space) : cut
  return `${trimEndWhile(whole, (character) => /[\s,;:]/.test(character))}…`
}
