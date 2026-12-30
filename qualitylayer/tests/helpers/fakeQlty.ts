// Qlty as `done` starts it: each line `// hint <count> <function>` of a file is one hint of its report.

import { mkdir } from "node:fs/promises"
import { basename, dirname } from "node:path"
import { qualityToolPath } from "../../src/core/code-quality/setup.ts"
import type { Ctx } from "../../src/ctx.ts"
import { fakeExecutable } from "./fakeExecutable.ts"

const SOURCE = `
import { readFileSync } from "node:fs"
const files = process.argv.slice(process.argv.indexOf("--") + 1)
const results = files.flatMap((uri) =>
  readFileSync(uri, "utf8").split("\\n").flatMap((line, i) => {
    const [, count, name] = /^\\/\\/ hint (\\d+) (\\w+)/.exec(line) ?? []
    return count === undefined ? [] : [{
      ruleId: "qlty:function-complexity",
      message: { text: "Function with high complexity (count = " + count + "): " + name },
      properties: { actual: Number(count) },
      locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: i + 1, startColumn: 1, endLine: i + 1, endColumn: 2 } } }],
    }]
  }))
console.log(JSON.stringify({ version: "2.1.0", runs: [{ tool: { driver: { name: "qlty", semanticVersion: "0.1.0", rules: [] } }, results }] }))
`

export async function installFakeQlty(ctx: Ctx): Promise<void> {
  const path = qualityToolPath(ctx)
  if (path === null) throw new Error("no Qlty for this platform")
  await mkdir(dirname(path), { recursive: true })
  fakeExecutable(dirname(path), basename(path, ".exe"), SOURCE)
}
