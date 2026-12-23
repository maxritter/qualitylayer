// The App writes component consent and the CLI reads it: one store, one checkout id.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { componentCmd } from "../../src/cli/commands/component.ts"
import { HumanConsentAuthority } from "../../src/core/factory-runtime/component-consent.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { ComponentDescriptor } from "../../src/factory-contracts.ts"
import { componentRoute } from "../../src/server/component-routes.ts"

const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-comp-trust-")))
const repoDir = join(root, "repo")
const ctx = realCtx({
  cwd: repoDir,
  env: { HOME: root, QUALITYLAYER_HOME: join(root, "ql-home"), PATH: process.env.PATH },
})
const consent = new HumanConsentAuthority()
let projectId = ""

beforeAll(async () => {
  await ctx.fs.mkdir(repoDir)
  await ctx.git.run(repoDir, ["init", "-q"])
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  await registerProject(ctx, repo.data)
  projectId = repo.data.id
  const made = await componentCmd(ctx, ["init", "pulse", "--kind", "check"])
  if (!made.ok) throw new Error(made.error.message)
})
afterAll(() => rm(root, { recursive: true, force: true }))

/** The App's own requests: a paired browser and the default checkout. */
async function app(method: string, path: string, payload?: unknown) {
  const url = new URL(`http://127.0.0.1:3456${path}`)
  const request = new Request(url, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  })
  const res = await componentRoute({ ctx, humanSessionId: "browser", consent }, request, url)
  if (!res) throw new Error(`Route not matched: ${path}`)
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

async function cliTrust() {
  const listed = await componentCmd(ctx, ["list", "--kind", "check"])
  const validated = await componentCmd(ctx, ["validate", "local/pulse"])
  if (!listed.ok || !validated.ok) throw new Error("the component CLI refused")
  const list = listed.data as { checkoutId: string; components: ComponentDescriptor[] }
  const one = validated.data as { descriptor: ComponentDescriptor; consentHint?: string }
  return {
    checkoutId: list.checkoutId,
    list: list.components.find((c) => c.ref === "local/pulse")?.trust,
    validate: one.descriptor.trust,
    hint: one.consentHint,
    digest: one.descriptor.digest,
  }
}

test("a component allowed in the App is allowed in the CLI, until its files change", async () => {
  const before = await cliTrust()
  expect([before.list, before.validate]).toEqual(["needs-consent", "needs-consent"])

  const scope = { projectId, checkoutId: "default" }
  const prepared = await app("POST", "/api/components/consent/prepare", {
    ...scope,
    kind: "component",
    id: "local/pulse",
    digest: before.digest,
    capabilities: ["commands"],
    expectedEpoch: 0,
  })
  expect(prepared.status).toBe(200)
  const confirmed = await app("POST", "/api/components/consent/confirm", {
    ...scope,
    challenge: prepared.body.challenge,
    digest: before.digest,
    expectedEpoch: 0,
  })
  expect(confirmed.status).toBe(200)

  const allowed = await cliTrust()
  expect([allowed.list, allowed.validate]).toEqual(["allowed", "allowed"])
  expect(allowed.hint).toBeUndefined()

  // The grant is bound to these exact bytes: an edit asks the person again.
  const script = join(repoDir, ".qualitylayer/components/pulse/run.sh")
  await writeFile(script, `${await readFile(script, "utf8")}\n# changed\n`)
  const edited = await cliTrust()
  expect([edited.list, edited.validate]).toEqual(["drifted", "drifted"])
  expect(edited.hint).toContain("Allow it again")
})
