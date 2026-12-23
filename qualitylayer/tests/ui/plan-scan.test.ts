import { describe, expect, test } from "bun:test"
import { verdictWords } from "../../src/core/pages/sections/plan.ts"
import { reviewOf } from "../../src/ui/steps/plan/plan-reviews.ts"
import { disagreement, gapTail, reviewHead, reviewItem } from "../../src/ui/steps/plan/plan-scan.ts"
import { artifactName, verdictLength } from "../../src/ui/steps/plan/plan-scan-core.ts"

// Each reader against the pattern it replaced: the same answer on what planners write, on
// adversarial runs of `;`, spaces, `·` and line breaks, and on seeded random lines.
const old = {
  gapTail: (s: string) => s.match(/(?:;\s*[^;·]+? gave no readable answer)+$/)?.[0] ?? "",
  disagreement: (s: string) => {
    const m = s.match(/^(.+?) disagrees(?::\s*(.*))?$/)
    return m ? { name: m[1], reason: m[2] } : null
  },
  reviewHead: (s: string) => {
    const m = s.match(/^\*\*(.+?)\*\*\s*·\s*(.*)$/) ?? s.match(/^\*\*(.+?):\*\*\s*(.*)$/)
    return m ? [m[1], m[2]] : null
  },
  reviewItem: (s: string) => {
    const m = s.match(/^\s*-\s+(.+?)\s·\s(.+)$/)
    return m ? [m[1], m[2]] : null
  },
  verdictLength: (s: string) =>
    /^(APPROVE|REVISE\b[^·]*?|BLOCK\b[^·]*?)(?=\s*·|$)/.exec(s)?.[0].length ?? -1,
  artifactName: (s: string) => /^\*\*Artifact:\s*([^*\n]+?)\.?\*\*/.exec(s)?.[1],
}

const scanners = {
  gapTail,
  disagreement,
  reviewHead,
  reviewItem,
  verdictLength,
  artifactName,
}

type Name = keyof typeof old

// `undefined` spelled out, so a reader that says "" where the pattern said undefined fails.
const shown = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) => (v === undefined ? "<undefined>" : v))

const same = (name: Name, input: string) =>
  expect({ input, got: shown(scanners[name](input)) }).toEqual({
    input,
    got: shown(old[name](input)),
  })

// The line breaks of JavaScript's `.`, and a space `\s` knows that `" "` does not.
const LS = String.fromCharCode(0x2028)
const PS = String.fromCharCode(0x2029)
const NBSP = String.fromCharCode(0xa0)

const spaces = " ".repeat(300)
const fixed: Record<Name, string[]> = {
  gapTail: [
    "Grok, Pi · Codex disagrees: needs the time; Pi gave no readable answer",
    "Grok · Codex disagrees: a; b; Pi gave no readable answer; Grok gave no readable answer",
    "Codex; Pi gave no readable answer · Grok gave no readable answer",
    "Codex",
    "; gave no readable answer",
    `;${spaces}x`,
    `;${spaces}x gave no readable answer`,
    ";".repeat(300),
    `;${"·".repeat(300)} gave no readable answer`,
    `${"; ".repeat(150)}Pi gave no readable answe`,
  ],
  disagreement: [
    "Codex disagrees: needs the time",
    "Codex disagrees",
    "Codex disagrees:",
    "Codex disagrees: a disagrees: b",
    " disagrees",
    "Codex disagrees today",
    `Codex disagrees:${spaces}x\ry`,
    `${" disagrees:".repeat(100)}\rz`,
  ],
  reviewHead: [
    "**Second opinion · Codex, GPT-6.1 Sol** · REVISE: 2 items · 2 taken",
    "**The Plan review could not run:** Codex could not be started.",
    "**Review panel · Codex, Pi** · approved · nothing to change.",
    "**a** **b** · c",
    "**",
    `**a**${spaces}x`,
    `**a** ·${spaces}y\rz`,
    `**${"** ".repeat(150)}`,
    `**a:**${spaces}y${LS}z`,
  ],
  reviewItem: [
    "- Error states · Taken",
    "- a · b · c",
    "-   · x",
    "- x",
    `-${spaces}x`,
    `-${spaces}·${spaces}`,
    `- ${" · ".repeat(100)}\rz`,
    `-\n · x`,
  ],
  verdictLength: [
    "APPROVE",
    "APPROVE · 0 findings",
    "APPROVED · x",
    "REVISE: 2 items · 2 taken",
    "REVISED · x",
    "BLOCK",
    "BLOCK: one thing",
    `REVISE${spaces}x`,
    `REVISE x${spaces}· y`,
    `BLOCK${"·".repeat(300)}`,
  ],
  artifactName: [
    "**Artifact: Settings · Plan reviewers.**",
    "**Artifact: Settings**",
    "**Artifact: **",
    "**Artifact: .**",
    "**Artifact:x*y**",
    `**Artifact:${spaces}x`,
    `**Artifact:${spaces}.**`,
    `**Artifact: a\nb**`,
  ],
}

describe("Plan line readers match the patterns they replaced", () => {
  for (const name of Object.keys(fixed) as Name[])
    test(`${name}: written and adversarial lines`, () => {
      for (const input of fixed[name]) same(name, input)
    })

  // Seeded, so a failure reproduces; the atoms are each pattern's own punctuation.
  const breaks = [" ", "\t", "\n", "\r", LS, PS, NBSP]
  const atoms: Record<Name, string[]> = {
    gapTail: [";", " ", "·", "x", "Pi", " gave no readable answer", "\n"],
    disagreement: ["a", " disagrees", ":", "x", ...breaks],
    reviewHead: ["*", "**", ":", ":**", "·", "a", ...breaks],
    reviewItem: ["-", "·", "a", " · ", ...breaks],
    verdictLength: ["·", "a", "_", "1", "-", ...breaks],
    artifactName: ["*", "**", ".", "a", " · ", ...breaks],
  }
  const starts: Record<Name, string[]> = {
    gapTail: [""],
    disagreement: [""],
    reviewHead: ["**", ""],
    reviewItem: ["-", " -", "\n-", ""],
    verdictLength: ["APPROVE", "REVISE", "BLOCK", "APPROVED", "REVISED", "X"],
    artifactName: ["**Artifact:", "**artifact:"],
  }
  for (const name of Object.keys(atoms) as Name[])
    test(`${name}: seeded random lines`, () => {
      let seed = 20261111
      // The generator's high bits: its low ones repeat after a few steps.
      const pick = <T>(list: T[]): T => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        return list[(seed >>> 16) % list.length] as T
      }
      const lengths = Array.from({ length: 14 }, (_, n) => n)
      for (let run = 0; run < 20000; run++) {
        let input = pick(starts[name])
        for (let n = pick(lengths); n > 0; n--) input += pick(atoms[name])
        if (shown(scanners[name](input)) !== shown(old[name](input))) same(name, input)
      }
    })

  test("the Reviews summary still puts an old verdict in words", () => {
    const oldSummary = (line: string) =>
      (line.match(/^\*\*(.+?)\*\*\s*·\s*(.*)$/)?.[2] ?? "")
        .trim()
        .replace(
          /^(APPROVE|REVISE\b[^·]*?|BLOCK\b[^·]*?)(?=\s*·|$)/,
          (verdict) => verdictWords(verdict) ?? verdict,
        )
    for (const summary of [
      "APPROVE",
      "APPROVE · 0 findings",
      "APPROVED · x",
      "REVISE: 2 items · 2 taken",
      "REVISE: 1 item",
      "BLOCK: one thing · 0 taken",
      "approved · nothing to change.",
      `REVISE: 3 items${spaces}· 3 taken`,
    ]) {
      const line = `**Plan review · Codex** · ${summary}`
      expect({ line, got: reviewOf(line)?.summary }).toEqual({ line, got: oldSummary(line) })
    }
  })
})

describe("Plan line readers finish on large adversarial lines", () => {
  // No clock: each input took the old patterns quadratic time; the readers only have to answer.
  const huge = 200_000
  test("each reader answers", () => {
    expect(gapTail(`;${" ".repeat(huge)}x`)).toBe("")
    expect(disagreement(`Codex disagrees:${" ".repeat(huge)}x\ry`)).toBeNull()
    expect(reviewHead(`**a** ·${" ".repeat(huge)}y\rz`)).toBeNull()
    expect(reviewItem(`-${" ".repeat(huge)}x`)).toBeNull()
    expect(verdictLength(`REVISE${" ".repeat(huge)}x`)).toBe(huge + 7)
    expect(artifactName(`**Artifact:${" ".repeat(huge)}x`)).toBeUndefined()
  })
})
