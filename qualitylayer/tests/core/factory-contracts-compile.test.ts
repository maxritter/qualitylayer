// Wave 2A contract verification: positive & negative TS consumer checks, PLAN_MARKDOWN_FORMATS
// compile-time tie, and 1:1 parity between closed block unions and factory/index.json.
import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { COMPONENTS_ROOT, INDEX_FILE } from "../../scripts/public/factory-components.ts"
import type { BoardCard } from "../../src/core/board/types.ts"
import type { Config } from "../../src/core/config-values.ts"
import { componentEngine, factoryEngine } from "../../src/core/factory/index.ts"
import type { ComponentEnginePort, FactoryEnginePort } from "../../src/core/factory/ports.ts"
import type { StartRequest } from "../../src/core/run/contracts.ts"
import type { Task } from "../../src/core/task/store.ts"
import {
  type CheckBlockId,
  type ComponentBridgeFromFrame,
  type ComponentBridgeFromHost,
  type ComponentBrowserApi,
  type ComponentRenderSpec,
  type DeterministicEdgeFact,
  type FactoryBrowserApi,
  type FactoryRoleId,
  PLAN_MARKDOWN_FORMATS,
  type PlanCustomSectionFormat,
  type PlanOptionalBlockId,
  type PlanSectionEdit,
  QL_CHECK_RESULT_FORMAT,
  QL_COMPONENT_BRIDGE,
  QL_COMPONENT_PROTOCOL,
  QL_FACTORY_PROFILE,
  type ReviewBlockId,
  type Tier1Primitive,
} from "../../src/factory-contracts.ts"
import type { AttentionKind, AttentionTarget } from "../../src/interaction/contracts.ts"
import type { MemoryTaskActivity } from "../../src/memory-contracts.ts"
import type { TaskDetail, TaskSummary } from "../../src/server/api-types.ts"
import { componentApi } from "../../src/ui/api-components.ts"
import { factoryApi } from "../../src/ui/api-factories.ts"
import {
  ComponentFrame,
  renderComponent,
  renderPreview,
  Tier1Block,
} from "../../src/ui/components-protocol/index.ts"
import { FactoryPage } from "../../src/ui/factory/FactoryPage.tsx"
import { FactoryParamsControls } from "../../src/ui/factory/FactoryParamsControls.tsx"

// Compile-time exhaustiveness witness: every PlanCustomSectionFormat must be in Tier1Primitive.
type AssertEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const _planFormatsMatchSubset: AssertEqual<
  PlanCustomSectionFormat,
  (typeof PLAN_MARKDOWN_FORMATS)[number]
> = true
const _planFormatsAreTier1: PlanCustomSectionFormat extends Tier1Primitive ? true : never = true

// Closed block union arrays: adding or removing a union member fails compile-time completeness!
const PLAN_OPTIONAL_BLOCKS: Record<PlanOptionalBlockId, true> = {
  "ql/plan/migration-rollback": true,
  "ql/plan/threat-matrix": true,
  "ql/plan/performance-budget": true,
  "ql/plan/release-notes-preview": true,
  "ql/plan/backward-compat-matrix": true,
  "ql/plan/blast-radius-map": true,
  "ql/plan/observability-plan": true,
}

const CHECK_BLOCKS: Record<CheckBlockId, true> = {
  "ql/check/project-checks": true,
  "ql/check/shell": true,
  "ql/check/qlty": true,
  "ql/check/betterleaks": true,
  "ql/check/osv-scanner": true,
  "ql/check/zizmor": true,
  "ql/check/opengrep": true,
  "ql/check/sonar": true,
  "ql/check/tla-ts": true,
  "ql/check/regression-test": true,
  "ql/check/flake-soak": true,
  "ql/check/bundle-budget": true,
  "ql/check/migration-dry-run": true,
  "ql/check/docs-links": true,
  "ql/check/a11y-contrast": true,
  "ql/check/compare-with-base": true,
  "ql/check/dead-code-check": true,
  "ql/check/i18n-key-parity": true,
  "ql/check/license-compliance": true,
  "ql/check/openapi-breaking-diff": true,
}

const REVIEW_BLOCKS: Record<ReviewBlockId, true> = {
  "ql/review/plan": true,
  "ql/review/security": true,
  "ql/review/independent": true,
  "ql/review/design": true,
  "ql/review/second-opinion": true,
  "ql/review/api-breaking": true,
  "ql/review/deslop-copy": true,
  "ql/review/performance": true,
  "ql/review/accessibility-audit": true,
  "ql/review/concurrency-and-races": true,
  "ql/review/prompt-injection-audit": true,
  "ql/review/sql-query-plan": true,
}

// Positive consumer type fixtures
const _positiveEngine: FactoryEnginePort = factoryEngine
const _positiveComponentEngine: ComponentEnginePort = componentEngine
const _positiveFactoryApi: FactoryBrowserApi = factoryApi
const _positiveComponentApi: ComponentBrowserApi = componentApi
const _positiveFact: DeterministicEdgeFact = "suite.incomplete"
const _positiveAttentionKind: AttentionKind = "factory-gate"
const _positiveAttentionTarget: AttentionTarget = {
  surface: "factory-stage",
  factoryRunId: "run-1",
  stageId: "verify",
  attemptId: "att-1",
}
const _positiveSectionEdit: PlanSectionEdit = {
  op: "component",
  component: "local/snowflake-lineage",
  anchor: { side: "after", target: "approach" },
}
const _positiveBridgeHost: ComponentBridgeFromHost = {
  type: QL_COMPONENT_BRIDGE,
  mount: "m1",
  kind: "init",
  seq: 0,
  component: { id: "local/snowflake-lineage", version: "1.0.0", kind: "plan-block" },
  data: {},
  theme: "light",
  reducedMotion: false,
  readOnly: false,
  width: 800,
  tokens: { "--ql-bg": "#ffffff" },
}
const _positiveBridgeFrame: ComponentBridgeFromFrame = {
  type: QL_COMPONENT_BRIDGE,
  mount: "m1",
  kind: "ready",
  protocol: QL_COMPONENT_PROTOCOL,
}
const _positiveOptionalHooks: {
  card: BoardCard["factory"]
  taskLayout: Task["layout"]
  startFactory: StartRequest["factory"]
  memoryAttempts: MemoryTaskActivity["attempts"]
  summaryFactory: TaskSummary["factory"]
  detailRun: TaskDetail["factoryRun"]
  configRoles: Config["factoryRoles"]
} = {
  card: { id: "ql/standard", parameters: { approvalCadence: "two-gates" } },
  taskLayout: "factory-v1",
  startFactory: undefined,
  memoryAttempts: [],
  summaryFactory: undefined,
  detailRun: null,
  configRoles: { "ql/planner": { agent: "claude-code", effort: "high" } },
}

// Negative TypeScript consumer fixtures (@ts-expect-error proves invalid shapes are rejected)
function _negativeFixtures() {
  // 1. Tier 2 render spec MUST declare fallback (cannot omit fallback).
  // @ts-expect-error Tier 2 requires fallback render tree
  const _badTier2: ComponentRenderSpec = {
    tier: 2,
    height: { initial: 280, max: 1200 },
    intents: ["open-file"],
    viewDigest: "a".repeat(64),
  }

  // 2. Bridge frame messages cannot invent privileged gate-approval intents.
  const _badBridge: ComponentBridgeFromFrame = {
    type: QL_COMPONENT_BRIDGE,
    mount: "m1",
    kind: "intent",
    // @ts-expect-error approve-gate is forbidden on ql:component-v1
    intent: "approve-gate",
  }

  // 3. FactoryRoleId is closed (no arbitrary worker role string).
  // @ts-expect-error unknown role id must fail compile check
  const _badRole: FactoryRoleId = "ql/admin"

  // 4. Bridge host tokens must carry `--ql-` prefix.
  const _badToken: ComponentBridgeFromHost = {
    type: QL_COMPONENT_BRIDGE,
    mount: "m1",
    kind: "update",
    seq: 1,
    // @ts-expect-error non --ql-* token key is rejected
    tokens: { "--custom-color": "#fff" },
  }

  return [_badTier2, _badBridge, _badRole, _badToken]
}

describe("Wave 2A frozen factory & component contracts", () => {
  test("protocol literals, PLAN_MARKDOWN_FORMATS tie, and stub exports are intact", () => {
    expect(_planFormatsMatchSubset).toBe(true)
    expect(_planFormatsAreTier1).toBe(true)
    expect(QL_FACTORY_PROFILE).toBe(1)
    expect(QL_COMPONENT_PROTOCOL).toBe(1)
    expect(QL_COMPONENT_BRIDGE).toBe("ql:component-v1")
    expect(QL_CHECK_RESULT_FORMAT).toBe("ql-check-result/v1")
    expect(PLAN_MARKDOWN_FORMATS).toEqual([
      "text",
      "key-rows",
      "bullets",
      "numbered",
      "table",
      "gallery",
      "fold",
    ])
    expect([
      _positiveEngine,
      _positiveComponentEngine,
      _positiveFactoryApi,
      _positiveComponentApi,
      _positiveFact,
      _positiveAttentionKind,
      _positiveAttentionTarget,
      _positiveSectionEdit,
      _positiveBridgeHost,
      _positiveBridgeFrame,
      _positiveOptionalHooks,
      _negativeFixtures,
      Tier1Block,
      ComponentFrame,
      renderComponent,
      renderPreview,
      FactoryPage,
      FactoryParamsControls,
    ]).toBeDefined()
  })

  test("closed block unions match ql/* catalog refs in factory/index.json, with no build or verify block", async () => {
    const raw = await readFile(join(COMPONENTS_ROOT, INDEX_FILE), "utf8")
    const index = JSON.parse(raw) as { components: Record<string, string> }
    const catalogRefs = new Set(Object.keys(index.components))

    const contractBlocks = [
      ...Object.keys(PLAN_OPTIONAL_BLOCKS),
      ...Object.keys(CHECK_BLOCKS),
      ...Object.keys(REVIEW_BLOCKS),
    ]

    for (const ref of contractBlocks) {
      expect(catalogRefs.has(ref), `Missing catalog entry for contract union member ${ref}`).toBe(
        true,
      )
    }

    const fiveFamilyCatalogRefs = [...catalogRefs]
      .filter((ref) => /^ql\/(plan|build|check|review|verify)\//.test(ref))
      .sort()
    expect(fiveFamilyCatalogRefs).toEqual([...contractBlocks].sort())
  })
})
