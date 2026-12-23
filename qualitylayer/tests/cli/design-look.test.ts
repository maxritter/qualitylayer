// An agent that starts a structured design can check it, look at it and find its operations with the
// commands the artifact skill names.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { designCmd } from "../../src/cli/commands/design.ts"
import { findChrome } from "../helpers/chrome.ts"
import { world } from "../helpers/lastingWorld.ts"

let w: Awaited<ReturnType<typeof world>>
let repo: Awaited<ReturnType<typeof w.repo>>
const data = async (result: Promise<Awaited<ReturnType<typeof designCmd>>>) => {
  const done = await result
  if (!done.ok) throw new Error(done.error.message)
  return done.data as Record<string, unknown>
}
beforeAll(async () => {
  w = await world({ offline: true })
  repo = await w.repo("design-look")
  const made = await data(designCmd(repo.ctx, ["init", "flow"]))
  expect(made).toMatchObject({ artifact: "flow", screens: [{ id: "scr_home", name: "Home" }] })
  expect(made).not.toHaveProperty("model")
  expect(String(made.message)).toContain(`--if-match ${made.revision}`)
})
afterAll(() => w.cleanup())

test("design apply --help lists the operations and an example that applies", async () => {
  const { usage } = await data(designCmd(repo.ctx, ["apply", "--help"]))
  const lines = String(usage).split("\n")
  for (const op of ["addScreen", "updateFlow", "addVariant", "setTokens"])
    expect(lines.some((line) => line.startsWith(`  ${op}: `))).toBe(true)
  const applied = await designCmd(repo.ctx, ["apply", "flow", "--ops", String(lines.at(-1))])
  expect(applied.ok).toBe(true)
})

test("artifact check reads a design by its rules, warnings as findings", async () => {
  const checked = await data(artifactCmd(repo.ctx, ["check", "flow"]))
  expect(checked).toMatchObject({
    file: ".qualitylayer/artifacts/flow/design.json",
    verification: "design rules",
    screens: 2,
  })
  expect(Array.isArray(checked.findings)).toBe(true)
  expect((await artifactCmd(repo.ctx, ["check", "flow", "--page", "x"])).ok).toBe(false)
})

test.skipIf(findChrome() === null)(
  "artifact shot draws the whole design, one screen, and refuses one it does not have",
  async () => {
    const { env } = repo.ctx
    const get = (name: string) =>
      name === "QUALITYLAYER_CHROME" ? (findChrome() ?? undefined) : env.get(name)
    const ctx = { ...repo.ctx, env: { ...env, get } }
    const shot = async (name: string, ...args: string[]) => {
      const out = join(repo.ctx.env.cwd(), `${name}.png`)
      const done = await artifactCmd(ctx, ["shot", "flow", "--out", out, ...args])
      return done.ok ? await Bun.file(out).bytes() : done.error.message
    }
    const whole = await shot("whole")
    const one = await shot("one", "--section", "scr_home")
    const address = await shot("address", "--section", "screen:scr_home")
    // Two screens hold more than one: the pictures are real and of different things.
    expect(one.length).toBeGreaterThan(1000)
    expect(address.length).toBeGreaterThan(1000)
    expect(whole.length).toBeGreaterThan(Math.max(one.length, address.length))
    expect(await shot("dark", "--theme", "dark")).toContain("drawn in light only")
    expect(await shot("none", "--section", "screen:nowhere")).toBe("This screen is unavailable.")
  },
  60_000,
)
