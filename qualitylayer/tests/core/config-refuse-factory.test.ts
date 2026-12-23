import { expect, test } from "bun:test"
import { refuseSettingsPatch } from "../../src/core/config-refuse.ts"

test("factory role settings refuse each malformed part with its own reason", () => {
  const cases: [unknown, string | null][] = [
    [{ factoryRoles: [] }, "factoryRoles must be an object"],
    [
      { factoryRoles: { "ql/chef": { agent: "claude-code" } } },
      "factoryRoles.ql/chef is not a role",
    ],
    [
      { factoryRoles: { "ql/planner": "claude" } },
      "factoryRoles.ql/planner.agent must be a native agent",
    ],
    [
      { factoryRoles: { "ql/planner": { agent: "nobody" } } },
      "factoryRoles.ql/planner.agent must be a native agent",
    ],
    [
      { factoryRoles: { "ql/planner": { agent: "claude-code", colour: "red" } } },
      "factoryRoles.ql/planner.colour is not a setting",
    ],
    [
      { factoryRoles: { "ql/planner": { agent: "claude-code", model: 4 } } },
      "factoryRoles.ql/planner.model is not a valid model id for claude-code",
    ],
    [
      { factoryRoles: { "ql/planner": { agent: "claude-code", model: "not a model" } } },
      "factoryRoles.ql/planner.model is not a valid model id for claude-code",
    ],
    [
      { factoryRoles: { "ql/planner": { agent: "claude-code", effort: "extreme" } } },
      "factoryRoles.ql/planner.effort must be low, medium, high, xhigh, max",
    ],
    [{ factoryRoles: { "ql/planner": { agent: "claude-code", model: "", effort: "high" } } }, null],
    [{ factoryRoles: {} }, null],
  ]
  for (const [patch, reason] of cases) expect(refuseSettingsPatch(patch)).toBe(reason)
})

test("default factory settings refuse stray keys, empty defaults and bad project values", () => {
  const cases: [unknown, string | null][] = [
    [{ defaultFactory: "ql/standard" }, "defaultFactory must be an object"],
    [{ defaultFactory: { fallback: "x" } }, "defaultFactory.fallback is not a setting"],
    [
      { defaultFactory: { default: "  " } },
      "defaultFactory.default must be a non-empty factory id",
    ],
    [{ defaultFactory: { default: 3 } }, "defaultFactory.default must be a non-empty factory id"],
    [{ defaultFactory: { projects: [] } }, "defaultFactory.projects must be an object"],
    [
      { defaultFactory: { projects: { a: "ql/standard", b: 7 } } },
      "defaultFactory.projects.b must be a factory id or null",
    ],
    [{ defaultFactory: { default: "ql/standard", projects: { a: null, b: "ql/hotfix" } } }, null],
    [{ defaultFactory: {} }, null],
  ]
  for (const [patch, reason] of cases) expect(refuseSettingsPatch(patch)).toBe(reason)
})
