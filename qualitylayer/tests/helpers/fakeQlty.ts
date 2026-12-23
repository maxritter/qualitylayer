// A Qlty stand-in that reads its findings from the files it is given: a line
// `// smell <rule> <count> [function]` is one finding there, worded as Qlty words it.

import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { runQuality } from "../../src/core/code-quality/engine.ts"
import { qualityToolPath } from "../../src/core/code-quality/setup.ts"
import type { QualityFinding, QualityResult } from "../../src/core/code-quality/types.ts"
import type { Ctx } from "../../src/ctx.ts"

const WORDS: Record<string, string> = {
  "function-complexity": "Function with high complexity",
  "return-statements": "Function with many returns",
  "nested-control-flow": "Deeply nested control flow",
  "file-complexity": "High total complexity",
}

export function smells(path: string, text: string): QualityFinding[] {
  return text.split("\n").flatMap((line, index) => {
    const smell = /\/\/ smell (\S+) (\d+)(?: (.+))?$/.exec(line)
    if (!smell) return []
    const [, rule = "", count = "0", symbol] = smell
    const unit = rule === "nested-control-flow" ? "level" : "count"
    return [
      {
        id: `${rule}-${index}`,
        rule: `qlty:${rule}`,
        path,
        line: index + 1,
        endLine: index + 1,
        message: `${WORDS[rule] ?? rule} (${unit} = ${count})${symbol ? `: ${symbol}` : ""}`,
        actual: Number(count),
        threshold: 1,
      },
    ]
  })
}

/** `calls` counts the runs; `fail` and `status` make the next runs end that way. */
export function fakeQlty() {
  const state = {
    calls: [] as string[][],
    fail: "",
    status: "failed" as "failed" | "timed_out",
  }
  const run: typeof runQuality = async (input): Promise<QualityResult> => {
    state.calls.push([...input.files])
    if (state.fail) return { status: state.status, reason: state.fail, findings: [], elapsedMs: 1 }
    const findings: QualityFinding[] = []
    for (const path of input.files)
      findings.push(...smells(path, await readFile(join(input.root, path), "utf8")))
    return { status: "complete", findings, elapsedMs: 1, version: "fake" }
  }
  return { state, run }
}

/** Puts a file where the managed Qlty binary is expected, so checks believe it is installed. */
export async function placeQltyBinary(ctx: Ctx): Promise<string> {
  const binary = qualityToolPath(ctx)
  if (!binary) throw new Error("no Qlty build for this platform")
  await mkdir(dirname(binary), { recursive: true })
  await writeFile(binary, "never executed")
  return binary
}
