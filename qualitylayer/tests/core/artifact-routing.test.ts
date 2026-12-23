import { expect, test } from "bun:test"
import { artifactDefault } from "../../src/core/artifact/recipient.ts"
import { researchEvidence } from "../../src/core/board/product-evidence.ts"
import { refuseSettingsPatch } from "../../src/core/config-refuse.ts"
import { settleConfig } from "../../src/core/config-settle.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"

test("standalone choice uses the configured provider and never redirects unavailable requests", () => {
  const config = settleConfig(DEFAULT_CONFIG, { artifactAgent: "codex" })
  expect(refuseSettingsPatch({ artifactAgent: "codex" })).toBeNull()
  expect(refuseSettingsPatch({ artifactAgent: "made-up" })).not.toBeNull()
  expect(artifactDefault(config, "claude-code")).toEqual("codex")
  const follow = settleConfig(config, { artifactAgent: "planner" })
  expect(artifactDefault(follow, "claude-code")).toBe(
    follow.planning.defaults.agent === "other" ? "claude-code" : follow.planning.defaults.agent,
  )
})
test("a claim is distinct from its parent and stays scoped to one product copy", () => {
  const entry = {
    id: "analysis",
    kind: "analysis" as const,
    title: "Family booking",
    description: "Private record",
    references: [],
    claims: [
      { id: "c26", text: "Choose together", sources: [], journey: [] },
      { id: "c27", text: "Different", sources: [], journey: [] },
    ],
  }
  const item = researchEvidence([entry], "one", "product:research:one:analysis#c26")
  expect(item.text).toBe("Choose together")
  expect(() => researchEvidence([entry], "two", "product:research:one:analysis#c26")).toThrow()
  expect(() => researchEvidence([entry], "one", "product:research:one:analysis#c99")).toThrow()
})

test("canvas authority is bound to the exact active turn and expires without implicit renewal", async () => {
  const { canEditCanvas } = await import("../../src/core/artifact/canvas-authority.ts")
  const now = Date.now()
  const turn = {
    scope: "task" as const,
    owner: "repo~slug",
    file: "artifacts/pay.html",
    at: now,
    open: true,
  }
  expect(canEditCanvas(turn, turn, now + 1000)).toBe(true)
  expect(canEditCanvas(turn, { ...turn, owner: "repo~other" }, now)).toBe(false)
  expect(canEditCanvas(turn, { ...turn, file: "artifacts/other.html" }, now)).toBe(false)
  expect(canEditCanvas({ ...turn, open: false }, turn, now)).toBe(false)
  expect(canEditCanvas(turn, turn, now + 15 * 60 * 1000)).toBe(false)
})

test("standalone recipient preference follows pages within one artifact and stays project-scoped", async () => {
  const { artifactChoiceKey } = await import("../../src/ui/quick-ask/agent-start.ts")
  const article = {
    scope: "project" as const,
    id: "team",
    file: "docs/artifacts/schedule/index.html",
  }
  expect(artifactChoiceKey(article)).toBe(
    artifactChoiceKey({ ...article, file: "docs/artifacts/schedule/confirmed.html" }),
  )
  expect(artifactChoiceKey(article)).not.toBe(artifactChoiceKey({ ...article, id: "other-team" }))
  expect(artifactChoiceKey(article)).not.toBe(
    artifactChoiceKey({ ...article, file: ".qualitylayer/artifacts/schedule/index.html" }),
  )
  expect(artifactChoiceKey(article)).not.toBe(
    artifactChoiceKey({ ...article, file: "docs/artifacts/people/index.html" }),
  )
})
