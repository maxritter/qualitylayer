import { afterAll, beforeAll, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { phaseText } from "#workflow"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { type World, world } from "../helpers/lastingWorld.ts"

let fixture: World
beforeAll(async () => {
  fixture = await world({ offline: true })
})
afterAll(async () => {
  await fixture?.cleanup()
})

const artifact = (name: string) => `---
colors:
  accent: "#2076c5"
---
# ${name}
`

test("offline artifact contexts refuse HTTP before reaching any provider", async () => {
  const repo = await fixture.repo("offline-http")
  for (const ctx of [fixture.ctxAt(fixture.root), repo.ctx])
    await expect(ctx.http.fetch("https://example.invalid/fixture-network-denial")).rejects.toThrow(
      "Artifact fixture HTTP is disabled",
    )
})

test("authoring and review prompts are shared with workflows and readable without a repository", async () => {
  const ctx = fixture.ctxAt(fixture.root)
  ctx.git.run = async () => {
    throw new Error("prompt reads must not resolve a repository or task")
  }
  const before = (await readdir(fixture.root, { recursive: true })).sort()
  for (const [args, topic, phase] of [
    [["guide"], "authoring", "artifact-authoring"],
    [["guide", "authoring"], "authoring", "artifact-authoring"],
    [["guide", "review"], "review", "artifact-check"],
  ] as const) {
    const result = await artifactCmd(ctx, [...args])
    expect(result.ok, JSON.stringify(result)).toBe(true)
    if (!result.ok) throw new Error(result.error.message)
    expect(result.data).toEqual({ topic, instructions: phaseText(phase) })
  }
  expect((await readdir(fixture.root, { recursive: true })).sort()).toEqual(before)
})

test("unknown guide topics and extra arguments are refused before resolving a repository", async () => {
  const ctx = fixture.ctxAt(fixture.root)
  ctx.git.run = async () => {
    throw new Error("invalid guide arguments must not resolve a repository")
  }
  for (const args of [
    ["guide", "missing"],
    ["guide", "review", "extra"],
    ["guide", "review", "--project"],
  ]) {
    const result = await artifactCmd(ctx, args)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error("invalid guide accepted")
    expect(result.error.code).toBe("bad_args")
  }
})

test("standalone artifacts link to reusable prompts without repeating their bodies", async () => {
  const repo = await fixture.repo("standalone-guidance")
  const made = await artifactCmd(repo.ctx, ["new", "settings"])
  expect(made.ok, JSON.stringify(made)).toBe(true)
  const inspected = await artifactCmd(repo.ctx, ["inspect", "settings"])
  expect(inspected.ok, JSON.stringify(inspected)).toBe(true)
  if (!made.ok || !inspected.ok) throw new Error("artifact unavailable")
  for (const hint of [
    (made.data as { message: string }).message,
    (inspected.data as { authoring: string }).authoring,
  ]) {
    expect(hint).toContain("qualitylayer artifact guide")
    expect(hint).toContain("once per artifact assignment")
    expect(hint).toContain("qualitylayer artifact guide review")
  }
  expect(inspected.data).not.toHaveProperty("instructions")
})

test("artifact context reads prose beside nested product tokens without creating root copies", async () => {
  const repo = await fixture.repo("nested-context")
  const product = "# Nested product\n"
  const source = artifact("Nested artifact")
  await repo.write({ "app/PRODUCT.md": product, "app/DESIGN.md": source })
  const before = await repo.git("status", "--porcelain")
  const result = await artifactCmd(repo.ctx, ["context", "--project"])
  expect(result.ok, JSON.stringify(result)).toBe(true)
  if (!result.ok) throw new Error(result.error.message)
  const context = result.data as {
    referenceData: Record<string, string>
    tokens: { source: string }
  }
  expect(context.tokens.source).toBe("app/DESIGN.md")
  expect(context.referenceData).toEqual({ "PRODUCT.md": product, "DESIGN.md": source })
  expect(await repo.ctx.fs.exists(`${repo.dir}/PRODUCT.md`)).toBe(false)
  expect(await repo.ctx.fs.exists(`${repo.dir}/DESIGN.md`)).toBe(false)
  expect(await repo.git("status", "--porcelain")).toBe(before)
})

test("root prose keeps precedence when tokens come from a nested artifact", async () => {
  const repo = await fixture.repo("root-context")
  const product = "# Root product\n"
  const source = "# Root artifact without tokens\n"
  await repo.write({
    "PRODUCT.md": product,
    "DESIGN.md": source,
    "app/PRODUCT.md": "# Nested product\n",
    "app/DESIGN.md": artifact("Nested artifact"),
  })
  const result = await artifactCmd(repo.ctx, ["context", "--project"])
  expect(result.ok, JSON.stringify(result)).toBe(true)
  if (!result.ok) throw new Error(result.error.message)
  const context = result.data as {
    referenceData: Record<string, string>
    tokens: { source: string }
  }
  expect(context.tokens.source).toBe("app/DESIGN.md")
  expect(context.referenceData).toEqual({ "PRODUCT.md": product, "DESIGN.md": source })
})
