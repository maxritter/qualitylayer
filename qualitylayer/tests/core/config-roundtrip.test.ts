// Settings saves the config it was given: PUT /api/config accepts exactly what GET /api/config
// returns, including each agent's added model ids. Temporary homes only; no agent runs.

import { afterEach, describe, expect, test } from "bun:test"
import {
  addModel,
  persistAddedModels,
  setAddedModels,
  setKnownModels,
} from "../../src/core/agents/model-values.ts"
import { readConfig, refuseSettingsPatch, writeConfig } from "../../src/core/config.ts"
import { ADDED_MODELS_MAX } from "../../src/core/config-values.ts"
import { getConfig, putConfig } from "../../src/server/api.ts"
import { memCtx } from "../helpers/memCtx.ts"

/** Ids each harness takes, written the way that harness writes them. */
const ADDED = {
  "claude-code": ["my-gateway/claude-opus-5-5", "gw:claude@v1", "team@host/claude:opus"],
  codex: ["my-proxy-model-1", "codex-local.v2"],
  pi: ["local-ollama/llama-4:70b", "openrouter/anthropic/claude-sonnet-5-5"],
  opencode: ["alibaba-token-plan/deepseek-v4.1-flash-1017", "openrouter/x/y:free"],
  grok: ["my-grok-model", "grok-local-2"],
  antigravity: ["configured-native-id"],
} as const
const AGENTS = Object.keys(ADDED) as (keyof typeof ADDED)[]

afterEach(() => {
  persistAddedModels(null)
  for (const agent of AGENTS) {
    setAddedModels(agent, [])
    setKnownModels(agent, null)
  }
})

/** What the browser does with a GET body before it PUTs it back. */
const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

describe("the config round-trips", () => {
  test("the GET body PUT back changes nothing, fresh and with ids added for every agent", async () => {
    const { ctx } = memCtx()
    for (const agent of AGENTS)
      await writeConfig(ctx, { addedModels: { [agent]: [...ADDED[agent]] } })
    const got = overTheWire(await getConfig(ctx))
    for (const agent of AGENTS) expect(got.addedModels[agent], agent).toEqual([...ADDED[agent]])
    const put = await putConfig(ctx, got)
    expect(put.ok).toBe(true)
    expect(overTheWire(await getConfig(ctx))).toEqual(got)

    {
      const { ctx } = memCtx()
      const got = overTheWire(await getConfig(ctx))
      expect(got.addedModels.cursor).toEqual([])
      expect(got.addedModels.antigravity).toEqual([])
      expect(refuseSettingsPatch(got, got.addedModels)).toBeNull()
      const put = await putConfig(ctx, got)
      expect(put.ok).toBe(true)
      expect(overTheWire(await getConfig(ctx))).toEqual(got)
    }
  })

  test("a list of the most it may hold round-trips; one more, or any for an agent that takes none, is refused", async () => {
    const { ctx } = memCtx()
    const ids = Array.from({ length: ADDED_MODELS_MAX }, (_, i) => `provider/model-${i}`)
    await writeConfig(ctx, { addedModels: { pi: ids } })
    const got = overTheWire(await getConfig(ctx))
    expect(got.addedModels.pi).toHaveLength(ADDED_MODELS_MAX)
    expect((await putConfig(ctx, got)).ok).toBe(true)
    const over = { addedModels: { pi: [...ids, "provider/one-more"] } }
    expect(refuseSettingsPatch(over, got.addedModels)).toContain("at most 50")

    expect(refuseSettingsPatch({ addedModels: { cursor: ["x"] } })).toBe(
      "Cursor takes no model ids of its own",
    )
    expect(refuseSettingsPatch({ addedModels: { cursor: "x" } })).not.toBeNull()
  })

  test("the patch the App saves for a model the person adds is accepted, for every agent that takes ids", async () => {
    const { ctx } = memCtx()
    const patches: unknown[] = []
    persistAddedModels((agent, ids) => patches.push({ addedModels: { [agent]: ids } }))
    for (const agent of AGENTS) addModel(agent, ADDED[agent][0])
    expect(patches).toHaveLength(AGENTS.length)
    for (const patch of patches) expect((await putConfig(ctx, overTheWire(patch))).ok).toBe(true)
    const kept = await readConfig(ctx)
    for (const agent of AGENTS) expect(kept.addedModels[agent]).toEqual([ADDED[agent][0]])
  })
})
