// Install and update bring QualityLayer's own hooks to today's shape in the place they have, and
// leave every other hook, and a hook the person took out, as it is.

import { expect, setDefaultTimeout, test } from "bun:test"
import { createHash } from "node:crypto"
import { configureAgents, revertAgentSettings } from "../../../src/core/install/agent-settings.ts"
import { withCurrentHook } from "../../../src/core/install/agent-settings-hook-list.ts"
import { memCtx } from "../../helpers/memCtx.ts"

setDefaultTimeout(20_000)
const HOME = "/home/u"
const CLI = `${HOME}/.qualitylayer/bin/qualitylayer`
const ACTIVITY = `${CLI} hook activity`
const CLAUDE = `${HOME}/.claude/settings.json`
const CODEX = `${HOME}/.codex/hooks.json`
const CONFIG = `${HOME}/.codex/config.toml`
const mine = { type: "command", command: "echo mine", timeout: 3 }
const now = { type: "command", command: ACTIVITY, timeout: 10, async: true }
const old = { type: "command", command: ACTIVITY, timeout: 10, async: false }

type Handler = Record<string, unknown>
type Doc = { hooks: Record<string, { matcher?: string; hooks: Handler[] }[]> }

/** Codex's own listing: each hook with a hash of its definition, trusted when config.toml has it. */
function codexListing(doc: Doc, config: string) {
  const states =
    (Bun.TOML.parse(config) as { hooks?: { state?: Record<string, { trusted_hash?: string }> } })
      .hooks?.state ?? {}
  const hooks = Object.entries(doc.hooks).flatMap(([event, groups]) =>
    groups.flatMap((group, index) =>
      group.hooks.map((handler, at) => {
        const key = `${CODEX}:${event.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()}:${index}:${at}`
        const hash = `sha256:${createHash("sha256").update(JSON.stringify(handler)).digest("hex")}`
        const saved = states[key]?.trusted_hash
        return {
          key,
          eventName: event[0]?.toLowerCase() + event.slice(1),
          handlerType: "command",
          command: handler.command,
          async: handler.async ?? false,
          matcher: group.matcher ?? null,
          timeoutSec: handler.timeout,
          sourcePath: CODEX,
          source: "user",
          pluginId: null,
          enabled: true,
          isManaged: false,
          statusMessage: null,
          additionalContextLimit: null,
          trustStatus: saved === undefined ? "untrusted" : saved === hash ? "trusted" : "modified",
          currentHash: hash,
        }
      }),
    ),
  )
  return { data: [{ cwd: `${HOME}/.codex`, hooks, warnings: [], errors: [] }] }
}

async function machine() {
  const mem = memCtx({ env: { HOME } })
  mem.ctx.home = `${HOME}/.qualitylayer`
  await mem.ctx.fs.writeFile(CLAUDE, "{}")
  await mem.ctx.fs.writeFile(CONFIG, 'model = "gpt-6-sol"\n')
  const read = async (file: string) => JSON.parse(await mem.ctx.fs.readFile(file)) as Doc
  mem.ctx.runtime = {
    bunVersion: async () => null,
    codexHooks: async () => codexListing(await read(CODEX), await mem.ctx.fs.readFile(CONFIG)),
  }
  await configureAgents(mem.ctx)
  return {
    ctx: mem.ctx,
    read,
    change: async (file: string, edit: (doc: Doc) => void) => {
      const doc = await read(file)
      edit(doc)
      await mem.ctx.fs.writeFile(file, JSON.stringify(doc))
    },
    trust: async () =>
      codexListing(await read(CODEX), await mem.ctx.fs.readFile(CONFIG)).data[0]?.hooks.find(
        (hook) => hook.command === ACTIVITY,
      )?.trustStatus,
  }
}

test("an earlier shape is refreshed in place; the person's hooks and their order stay", async () => {
  const m = await machine()
  let picker: unknown
  await m.change(CLAUDE, (doc) => {
    picker = doc.hooks.PostToolUse?.[1]
    doc.hooks.PostToolUse = [
      { matcher: "Edit", hooks: [mine] },
      { hooks: [mine, old, { ...mine, command: "echo last" }] },
      picker as Doc["hooks"][string][number],
    ]
  })
  const results = await configureAgents(m.ctx)
  expect(results.map((result) => result.id)).toContain("claude-code:activity-hook")
  const after = (await m.read(CLAUDE)).hooks.PostToolUse
  expect(after).toEqual([
    { matcher: "Edit", hooks: [mine] },
    { hooks: [mine, now, { ...mine, command: "echo last" }] },
    picker as Doc["hooks"][string][number],
  ])
  const text = await m.ctx.fs.readFile(CLAUDE)
  await configureAgents(m.ctx)
  expect(await m.ctx.fs.readFile(CLAUDE)).toBe(text)
  await revertAgentSettings(m.ctx)
  expect((await m.read(CLAUDE)).hooks.PostToolUse).toEqual([
    { matcher: "Edit", hooks: [mine] },
    { hooks: [mine, { ...mine, command: "echo last" }] },
  ])
})

test("a hook the person removed stays removed, and one QualityLayer never set is not taken over", async () => {
  const m = await machine()
  await m.change(CLAUDE, (doc) => {
    doc.hooks.Stop = []
  })
  await configureAgents(m.ctx)
  expect((await m.read(CLAUDE)).hooks.Stop).toEqual([])

  const mem = memCtx({ env: { HOME } })
  mem.ctx.home = `${HOME}/.qualitylayer`
  await mem.ctx.fs.writeFile(CLAUDE, JSON.stringify({ hooks: { PostToolUse: [{ hooks: [old] }] } }))
  await configureAgents(mem.ctx)
  const doc = JSON.parse(await mem.ctx.fs.readFile(CLAUDE)) as Doc
  expect(doc.hooks.PostToolUse?.[0]).toEqual({ hooks: [old] })
})

test("Codex keeps trusting a refreshed hook when the trust was ours, and the person's own trust is never overridden", async () => {
  const m = await machine()
  const setOld = (handler: Handler) =>
    m.change(CODEX, (doc) => {
      const group = doc.hooks.PostToolUse?.[0]
      if (group) group.hooks = [handler]
    })
  expect(await m.trust()).toBe("trusted")
  // As an earlier installer left it: its shape, and the trust it recorded for that shape.
  const hashOf = (handler: Handler) =>
    `sha256:${createHash("sha256").update(JSON.stringify(handler)).digest("hex")}`
  const { async: _, ...earlier } = now
  await setOld(earlier)
  const swap = async (file: string) =>
    m.ctx.fs.writeFile(
      file,
      (await m.ctx.fs.readFile(file)).replaceAll(hashOf(now), hashOf(earlier)),
    )
  await swap(CONFIG)
  await swap(`${m.ctx.home}/agent-settings.json`)
  expect(await m.trust()).toBe("trusted")
  await configureAgents(m.ctx)
  expect((await m.read(CODEX)).hooks.PostToolUse?.[0]).toEqual({ hooks: [now] })
  expect(await m.trust()).toBe("trusted")

  // Trusted by the person: a new shape would need their review, so the hook stays as it is.
  await setOld(earlier)
  await swap(CONFIG)
  const records = `${m.ctx.home}/agent-settings.json`
  const saved = JSON.parse(await m.ctx.fs.readFile(records)) as { applied: { id: string }[] }
  saved.applied = saved.applied.filter((record) => record.id !== "codex:activity-hook:trust")
  await m.ctx.fs.writeFile(records, JSON.stringify(saved))
  await configureAgents(m.ctx)
  expect((await m.read(CODEX)).hooks.PostToolUse?.[0]).toEqual({ hooks: [earlier] })
  expect(await m.trust()).toBe("trusted")
})

test("another matcher or a flat event moves only our handler; duplicates become one", () => {
  const wanted = { matcher: "Edit", hooks: [now] }
  expect(withCurrentHook([{ matcher: "Write", hooks: [old, mine] }], ACTIVITY, wanted)).toEqual([
    { matcher: "Write", hooks: [mine] },
    wanted,
  ])
  expect(withCurrentHook([{ hooks: [old] }, mine, old], ACTIVITY, now)).toEqual([now, mine])
  expect(withCurrentHook([{ hooks: [mine, old] }], ACTIVITY, now)).toEqual([mine, now])
})
