// Factory, component and settings controls the App has, by command: triggers, drafts, a copy, taking a
// default back, permissions given to components.
import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { componentCmd } from "../../src/cli/commands/component.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { settingsCmd } from "../../src/cli/commands/settings.ts"
import { readConfig } from "../../src/core/config.ts"
import { beginFactoryDraft } from "../../src/core/factory/draft.ts"
import {
  HumanConsentAuthority,
  setLocalAutomationRecord,
} from "../../src/core/factory-runtime/component-consent.ts"
import { checkoutIdOf } from "../../src/core/factory-runtime/paths.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { underItsAgent } from "../helpers/processesAbove.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}
const refusal = (result: Result<unknown>) => (result.ok ? "" : result.error.message)

async function setup(agent = false) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "ql-parity-")))
  roots.push(base)
  const root = join(base, "repo")
  await mkdir(root)
  const session = "parity-session"
  const ctx = realCtx({
    cwd: root,
    env: {
      HOME: base,
      QUALITYLAYER_HOME: join(base, "home"),
      PATH: process.env.PATH,
      QUALITYLAYER_NO_COCKPIT: "1",
      QUALITYLAYER_NO_BROWSER: "1",
      ...(agent ? { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: session } : {}),
    },
  })
  underItsAgent(ctx)
  await ctx.git.run(root, ["init", "-q"])
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  const place = { projectId: repo.id, checkoutId: checkoutIdOf(root), root }
  const types = async (words: string) => {
    const dir = join(base, ".claude/projects", root.replace(/[^a-zA-Z0-9]/g, "-"))
    await mkdir(dir, { recursive: true })
    const row = {
      type: "user",
      sessionId: session,
      timestamp: new Date().toISOString(),
      message: { role: "user", content: words },
    }
    await writeFile(join(dir, `${session}.jsonl`), `${JSON.stringify(row)}\n`)
  }
  return { ctx, root, place, types }
}

test("triggers: their state here, off, and a dry run; switching on stays the person's", async () => {
  const { ctx, root, place } = await setup()
  const listed = await factoryCmd(ctx, ["triggers"])
  expect(listed.ok && listed.terminalText).toContain("ql/watcher  watch  off · never ran here")

  // As the person's own click in the App leaves it.
  await setLocalAutomationRecord(ctx, place, "ql/watcher", "watch", {
    enabledLocally: true,
    consentedDefinitionDigest: "older",
  })
  const on = await factoryCmd(ctx, ["triggers", "ql/watcher"])
  expect(on).toMatchObject({ data: { items: [{ enabledLocally: true, consentStale: true }] } })
  expect(on.ok && on.terminalText).toContain("qualitylayer app ensure")
  expect(refusal(await factoryCmd(ctx, ["triggers", "on", "ql/watcher", "watch"]))).toContain(
    "Only the person",
  )
  unwrap(await factoryCmd(ctx, ["triggers", "off", "ql/watcher", "watch"]))
  expect(await factoryCmd(ctx, ["triggers", "ql/watcher"])).toMatchObject({
    data: { items: [{ enabledLocally: false }] },
  })

  expect(await factoryCmd(ctx, ["triggers", "try", "ql/watcher", "watch"])).toMatchObject({
    data: { matched: true, targetStage: "triage" },
  })
  await writeFile(join(root, "event.json"), '{"provider":"github","event":"push"}')
  const args = ["triggers", "try", "ql/watcher", "watch", "--event"]
  expect(await factoryCmd(ctx, [...args, "event.json"])).toMatchObject({ data: { matched: false } })
  await writeFile(join(root, "event.json"), "[]")
  for (const wrong of [
    [...args, "event.json"],
    [...args, "missing.json"],
    ["triggers", "off", "ql/watcher", "nope"],
    ["triggers", "off", "ql/watcher"],
    ["triggers", "ql/watcher", "--all"],
  ])
    expect((await factoryCmd(ctx, wrong)).ok, wrong.join(" ")).toBe(false)
})

test("copy writes a runnable copy and never over another", async () => {
  const { ctx, root } = await setup()
  expect(await factoryCmd(ctx, ["copy", "ql/hotfix"])).toMatchObject({
    data: { factoryId: "hotfix-copy" },
  })
  const yamlOf = (name: string) => join(root, ".qualitylayer/factories", name, "factory.yaml")
  const own = `# Ours since May.\n${await readFile(yamlOf("hotfix-copy"), "utf8")}`
  expect(own).toContain("# A full copy of ql/blueprint/hotfix, yours to change.")
  await writeFile(yamlOf("hotfix-copy"), own)
  expect(await factoryCmd(ctx, ["copy", "hotfix-copy", "--as", "mine"])).toMatchObject({ ok: true })
  expect(await readFile(yamlOf("mine"), "utf8")).toStartWith("# Ours since May.\n# A full copy of")
  expect(refusal(await factoryCmd(ctx, ["copy", "ql/hotfix"]))).toContain("already exists")
  expect((await factoryCmd(ctx, ["copy", "ql/hotfix", "--force"])).ok).toBe(false)
})

test("a waiting draft: show, save with its conflicts, and discard on the person's words", async () => {
  const { ctx, root, place, types } = await setup(true)
  unwrap(await factoryCmd(ctx, ["copy", "ql/hotfix", "--as", "mine"]))
  const live = join(root, ".qualitylayer/factories/mine/factory.yaml")
  const original = await readFile(live, "utf8")
  expect(refusal(await factoryCmd(ctx, ["draft", "show", "mine"]))).toContain("No draft")
  const draft = async (name: string) => {
    const file = join(await beginFactoryDraft(ctx, place, "mine"), "factory.yaml")
    await writeFile(file, original.replace(/^name: .*$/m, `name: ${name}`))
  }
  await draft("Drafted")
  expect(await factoryCmd(ctx, ["draft", "show", "mine"])).toMatchObject({
    data: { valid: true, files: [{ relPath: "factory.yaml" }] },
  })
  unwrap(await factoryCmd(ctx, ["draft", "save", "mine"]))
  expect(await readFile(live, "utf8")).toContain("name: Drafted")

  await draft("Second")
  await writeFile(live, `${original}\n# changed meanwhile\n`)
  expect(refusal(await factoryCmd(ctx, ["draft", "save", "mine"]))).toContain("--merged")
  const over = ["draft", "save", "mine", "--over"]
  expect(refusal(await factoryCmd(ctx, over))).toContain("Only the person")
  await types("replace it with the draft")
  expect((await factoryCmd(ctx, [...over, "--asked", "not what they said"])).ok).toBe(false)
  expect(await readFile(live, "utf8")).toContain("# changed meanwhile")
  unwrap(await factoryCmd(ctx, [...over, "--asked", "replace it with the draft"]))
  expect(await readFile(live, "utf8")).toContain("name: Second")

  await draft("Third")
  await writeFile(live, `${original}\n# changed again\n`)
  unwrap(await factoryCmd(ctx, ["draft", "save", "mine", "--merged"]))
  expect(await readFile(live, "utf8")).toContain("name: Third")

  await draft("Fourth")
  expect(refusal(await factoryCmd(ctx, ["draft", "discard", "mine"]))).toContain("Only the person")
  await types("drop that draft")
  unwrap(await factoryCmd(ctx, ["draft", "discard", "mine", "--asked", "drop that draft"]))
  expect(refusal(await factoryCmd(ctx, ["draft", "show", "mine"]))).toContain("No draft")
  expect(await readFile(live, "utf8")).toContain("name: Third")
  expect((await factoryCmd(ctx, ["draft", "show", "ql/hotfix"])).ok).toBe(false)
  expect((await factoryCmd(ctx, ["draft", "show", "mine", "--over"])).ok).toBe(false)
})

test("a default factory: checked by settings set as in the App, and taken back", async () => {
  const { ctx, place } = await setup()
  const key = `defaultFactory.projects.${place.projectId}`
  for (const args of [
    ["set", "defaultFactory.default", "local/none"],
    ["set", "defaultFactory.default", "null"],
    ["set", key, "nonsense/x"],
    ["set", "defaultFactory.projects.no-such-project", "ql/hotfix"],
  ])
    expect((await settingsCmd(ctx, args)).ok, args.join(" ")).toBe(false)
  expect((await readConfig(ctx)).defaultFactory).toBeUndefined()

  unwrap(await settingsCmd(ctx, ["set", key, "ql/hotfix"]))
  unwrap(await settingsCmd(ctx, ["set", key, "null"]))
  expect((await readConfig(ctx)).defaultFactory?.projects).toEqual({})

  unwrap(await factoryCmd(ctx, ["default-for", "global", "ql/bugfix"]))
  unwrap(await factoryCmd(ctx, ["default-for", "project", "ql/hotfix"]))
  expect(await factoryCmd(ctx, ["default-for", "project", "default"])).toMatchObject({
    data: { factoryId: "ql/bugfix", cleared: true },
  })
  expect((await readConfig(ctx)).defaultFactory?.projects).toEqual({})
  expect(await factoryCmd(ctx, ["default-for", "global", "default"])).toMatchObject({
    data: { factoryId: "ql/standard" },
  })
})

test("component grants lists what the person allowed; revoke takes it back", async () => {
  const { ctx, place } = await setup()
  unwrap(await componentCmd(ctx, ["init", "pulse", "--kind", "check"]))
  const trust = async () =>
    (
      unwrap(await componentCmd(ctx, ["validate", "local/pulse"])) as {
        descriptor: { trust: string; digest: string }
      }
    ).descriptor
  const { digest } = await trust()
  const consent = new HumanConsentAuthority()
  const asked = await consent.prepare(ctx, "person", place, {
    kind: "component",
    id: "local/pulse",
    digest,
    capabilities: ["commands"],
    expectedEpoch: 0,
  })
  if (!asked.ok) throw new Error(asked.message)
  const { challenge } = asked.data
  await consent.confirm(ctx, "person", place, { challenge, digest, expectedEpoch: 0 })
  expect((await trust()).trust).toBe("allowed")
  expect(await componentCmd(ctx, ["grants"])).toMatchObject({
    data: { grants: [{ id: "local/pulse" }] },
  })

  expect((await componentCmd(ctx, ["revoke"])).ok).toBe(false)
  expect((await componentCmd(ctx, ["revoke", "local/other"])).ok).toBe(false)
  unwrap(await componentCmd(ctx, ["revoke", "pulse"]))
  expect((await trust()).trust).toBe("needs-consent")
  expect(await componentCmd(ctx, ["grants"])).toMatchObject({ data: { grants: [] } })
})
