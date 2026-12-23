// Every command and hook loads `main-dispatch.ts` and, through `main.ts`, `design.ts`: the App's component
// library stays out of both.

import { expect, test } from "bun:test"
import { join } from "node:path"

test("starting the CLI loads no App component library", async () => {
  const main = join(import.meta.dir, "../../src/main-dispatch.ts")
  const design = join(import.meta.dir, "../../src/cli/commands/design.ts")
  const script = `await import(${JSON.stringify(main)})
await import(${JSON.stringify(design)})
console.log(JSON.stringify(Object.keys(require.cache)))`
  const run = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" })
  const loaded = JSON.parse(await new Response(run.stdout).text()) as string[]
  expect(loaded).toContain(main)
  expect(loaded.filter((file) => /@base-ui|src\/ui\/design\//.test(file))).toEqual([])
})
