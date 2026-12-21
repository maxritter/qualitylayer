// Frozen v16 wire & domain contract:
// - Open Factory Spec v0.2.0 + x-qualitylayer profile 1 (Profile v1.0.0)
// - QL Component Protocol v1.0.0 (protocol: 1, bridge: ql:component-v1, checks: ql-check-result/v1)
// Pure types + import-free constants only. Zero server/Node imports — safe for CLI, server, browser UI & demo.

import type { NativeAgent } from "./core/agents/ids.ts"
import type { DefaultsEffort, EffortChoice } from "./core/config-values.ts"
import type { MemoryKeptList } from "./memory-contracts.ts"

export const OFS_SCHEMA_VERSION = "0.2.0" as const
export const QL_FACTORY_PROFILE = 1 as const
export const QL_COMPONENT_PROTOCOL = 1 as const
export const QL_COMPONENT_BRIDGE = "ql:component-v1" as const
export const QL_CHECK_RESULT_FORMAT = "ql-check-result/v1" as const
export const STANDARD_FACTORY_ID = "ql/standard" as const
export const FACTORIES_REPO_DIR = ".qualitylayer/factories" as const
export const COMPONENTS_REPO_DIR = ".qualitylayer/components" as const
export const RESERVED_FACTORY_NAMES: readonly string[] = ["ql", "standard"] as const

// ---------------------------------------------------------------------------
// 1. Canonical Scopes, Refs & StageSurface
// ---------------------------------------------------------------------------

/** Opaque checkout-scoped factory reference (prevents worktree collision across shared repoId). */
export type FactoryRef = {
  projectId: string
  checkoutId: string
  factoryId: string
}

/** Checkout scope for component listing, preview & trust management (independent of one factory). */
export type ComponentScope = {
  projectId: string
  checkoutId: string
}

export type StageSurface = "plan" | "build" | "checks" | "reviews" | "verify" | "stage"

export type LegacyStepProjection = "plan" | "implement" | "verify"

// ---------------------------------------------------------------------------
// 2. 5-Family Composable Building Blocks & PlanSectionEdit
// ---------------------------------------------------------------------------

export type PlanBuiltinSlotId =
  | "your-turn"
  | "approve"
  | "your-request"
  | "summary"
  | "success-measure"
  | "interface"
  | "diagrams"
  | "what-breaks"
  | "why"
  | "approach"
  | "problem"
  | "rollout-and-operations"
  | "must-keep-working"
  | "scope"
  | "first-release"
  | "done-means"
  | "decided-with-you"
  | "decisions-made-for-you"
  | "prerequisites"
  | "reviews"
  | "added-while-building"
  | "technical"
  | "current-system"
  | "data-and-interfaces"
  | "engineering-decisions"
  | "assumptions"
  | "read-the-plan"

export type PlanOptionalBlockId =
  | "ql/plan/current-state"
  | "ql/plan/desired-end-state"
  | "ql/plan/phases"
  | "ql/plan/automated-vs-manual-proof"
  | "ql/plan/api-contract"
  | "ql/plan/data-privacy"
  | "ql/plan/migration-rollback"
  | "ql/plan/references"
  | "ql/plan/threat-matrix"
  | "ql/plan/performance-budget"
  | "ql/plan/release-notes-preview"
  | "ql/plan/backward-compat-matrix"
  | "ql/plan/blast-radius-map"
  | "ql/plan/observability-plan"

export type BuildBlockId =
  | "ql/build/slices"
  | "ql/build/tdd"
  | "ql/build/local-proof"
  | "ql/build/visual-capture"
  | "ql/build/simplify"

export type CheckBlockId =
  | "ql/check/project-checks"
  | "ql/check/shell"
  | "ql/check/qlty"
  | "ql/check/betterleaks"
  | "ql/check/osv-scanner"
  | "ql/check/zizmor"
  | "ql/check/opengrep"
  | "ql/check/sonar"
  | "ql/check/tla-ts"
  | "ql/check/flake-soak"
  | "ql/check/bundle-budget"
  | "ql/check/migration-dry-run"
  | "ql/check/docs-links"
  | "ql/check/a11y-contrast"
  | "ql/check/dead-code-check"
  | "ql/check/i18n-key-parity"
  | "ql/check/license-compliance"
  | "ql/check/openapi-breaking-diff"

export type ReviewBlockId =
  | "ql/review/plan"
  | "ql/review/security"
  | "ql/review/independent"
  | "ql/review/design"
  | "ql/review/second-opinion"
  | "ql/review/api-breaking"
  | "ql/review/deslop-copy"
  | "ql/review/performance"
  | "ql/review/accessibility-audit"
  | "ql/review/concurrency-and-races"
  | "ql/review/prompt-injection-audit"
  | "ql/review/sql-query-plan"

export type VerifyBlockId =
  | "ql/verify/code-diff"
  | "ql/verify/visual-compare"
  | "ql/verify/acceptance-proof"
  | "ql/verify/memory-maintain"
  | "ql/verify/pr-draft"
  | "ql/verify/jira-sync"
  | "ql/verify/pr-watch"

/** Single source of truth shared by validator (WS1) and PlanStepPage renderer (WS4). */
export const IMMOVABLE_PLAN_SLOTS: readonly PlanBuiltinSlotId[] = [
  "your-turn",
  "approve",
  "your-request",
  "summary",
  "success-measure",
  "decided-with-you",
  "decisions-made-for-you",
  "prerequisites",
  "reviews",
  "added-while-building",
  "technical",
  "current-system",
  "data-and-interfaces",
  "engineering-decisions",
  "assumptions",
  "read-the-plan",
] as const

export const UNOMITTABLE_PLAN_SLOTS: readonly PlanBuiltinSlotId[] = [
  "your-turn",
  "approve",
  "your-request",
  "summary",
  "decided-with-you",
  "prerequisites",
  "reviews",
  "added-while-building",
  "read-the-plan",
] as const

export type PlanCustomSectionFormat =
  | "text"
  | "key-rows"
  | "bullets"
  | "numbered"
  | "table"
  | "gallery"
  | "fold"

export type PlanSectionEdit =
  | {
      op: "add"
      id: string
      title: string
      as: PlanCustomSectionFormat
      anchor: { side: "after" | "before"; target: string }
      hint?: string
      originFile?: string
    }
  | {
      op: "component"
      component: ComponentRef
      title?: string
      anchor?: { side: "after" | "before"; target: string }
    }
  | {
      op: "move"
      target: string
      anchor: { side: "after" | "before"; target: string }
    }
  | {
      op: "omit"
      target: string
    }

export type ResolvedPlanLayout = {
  orderedSlots: ReadonlyArray<{
    id: string
    title: string
    builtIn: boolean
    format?: PlanCustomSectionFormat
    component?: ComponentRef
    omittedFromPrompt?: boolean
    originFile?: string
  }>
  diagnostics: FactoryDiagnostic[]
}

// ---------------------------------------------------------------------------
// 3. MemoryStagePolicy & Attempt-Aware Byte-Bounded Memory Ledger
// ---------------------------------------------------------------------------

export type MemoryReadScope = boolean | readonly ("project" | "personal")[]

export type MemoryStagePolicyObject = {
  read: MemoryReadScope
  capture: boolean
  maintain: boolean
  tags?: readonly string[]
}

export type MemoryStagePolicy = "auto" | "read-only" | "off" | MemoryStagePolicyObject

/** Authenticated policy derived BEFORE process spawn and enforced on hooks, MCP, CLI & egress. */
export type EffectiveMemoryPolicy = {
  declared: MemoryStagePolicy
  policyEpoch: number
  canReadProject: boolean
  canReadPersonal: boolean
  canInjectSessionPrompt: boolean
  canCapture: boolean
  canMaintain: boolean
  tags: readonly string[]
  /** True when a session that previously saw personal lessons MUST NOT be reused/resumed here. */
  requiresIsolatedContext: boolean
  summary: string
  localRestriction?: string
}

/** Attempt-aware bounded activity record (replaces unbounded legacy flat step buckets). */
export type FactoryMemoryAttemptRecord = {
  attemptId: string
  runId: string
  stageId: string
  stageLabel: string
  round: number
  canMaintain: boolean
  recordedAt: number
  used: string[]
  saved: string[]
  kept?: Partial<
    Record<MemoryKeptList, Array<{ id: string; replacedBy?: string; reason?: string }>>
  >
}

// ---------------------------------------------------------------------------
// 4. LocalRoleBinding & Teammate Readiness
// ---------------------------------------------------------------------------

export type FactoryRoleId = "ql/planner" | "ql/builder" | "ql/reviewer" | "ql/fast"

export const FACTORY_ROLES: readonly FactoryRoleId[] = [
  "ql/planner",
  "ql/builder",
  "ql/reviewer",
  "ql/fast",
] as const

export type OfsWorkerRole =
  | "foreman"
  | "triage"
  | "spec"
  | "implement"
  | "review"
  | "verify"
  | "custom"

export type PermissionCeiling = "own" | "fewer"

export type WorkerBindingSpec = {
  agent: NativeAgent
  model?: string
  effort?: DefaultsEffort
}

export type WorkerFallbackEntry = { uses: FactoryRoleId } | WorkerBindingSpec

export type RoleBindingStatus =
  | "ready"
  | "fallback-applied"
  | "degraded-same-family"
  | "missing-cli"
  | "missing-auth"
  | "family-conflict"
  | "permission-blocked"
  | "unsupported-capability"

export type LocalRoleBinding = {
  workerId: string
  stageId?: string
  workerRole: OfsWorkerRole
  role?: FactoryRoleId
  pin?: WorkerBindingSpec
  resolvedAgent: NativeAgent | null
  resolvedModel: string
  resolvedEffort: EffortChoice
  /** Concrete model maker (anthropic/openai/google/xai/unknown); "unknown" cannot satisfy different-family. */
  modelFamily: string | null
  permissionCeiling: PermissionCeiling
  requiresPerRunBypassConfirm: boolean
  status: RoleBindingStatus
  reason?: string
  remediation?: {
    label: string
    action: "map-role" | "setup-agent" | "choose-factory" | "approve-fallback"
    targetRole?: FactoryRoleId
    targetAgent?: NativeAgent
  }
  source: "settings" | "pin" | "fallback" | "local-override" | "launch"
}

export type GitFileShareState =
  | "ignored"
  | "untracked"
  | "staged"
  | "tracked-dirty"
  | "committed"
  | "not-a-repo"
  | "unknown"

export type FactoryGitVisibility = {
  overall: "ignored" | "uncommitted" | "committed" | "pushed" | "not-a-repo" | "unknown"
  files: ReadonlyArray<{
    relPath: string
    state: GitFileShareState
    ignoreSource?: string
    ignoreLine?: number
    ignorePattern?: string
  }>
  runtimeFilesStillIgnored: boolean
  suggestedGitignorePatch?: string
}

export type FactoryTeammateReadiness = {
  ref: FactoryRef
  validDefinition: boolean
  readyOnThisMachine: boolean
  unsupportedCapabilities: ReadonlyArray<{
    kind:
      | "hooks"
      | "mcpServers"
      | "secrets"
      | "networkPolicy"
      | "runner-os"
      | "forge-cli"
      | "import"
    detail: string
  }>
  bindings: LocalRoleBinding[]
  requiredTools: ReadonlyArray<{
    tool: string
    available: boolean
    required: boolean
    reason?: string
    remediation?: string
  }>
  unconsentedItems: ReadonlyArray<{
    kind: "command-set" | "automation" | "tool-map" | "permission" | "component"
    id: string
    digest: string
    summary: string
    sourceFile: string
  }>
  gitVisibility: FactoryGitVisibility
}

// ---------------------------------------------------------------------------
// 5. FactorySpec — Validated OFS v0.2.0 + x-qualitylayer Profile 1 Representation
// ---------------------------------------------------------------------------

export type WhenCondition = {
  changed?: readonly string[]
  notChanged?: readonly string[]
  param?: string
  is?: string | number | boolean
  in?: readonly (string | number | boolean)[]
  all?: readonly WhenCondition[]
  any?: readonly WhenCondition[]
}
export type StageGuardrails = {
  maxAttempts?: number
  maxMinutes?: number
  onExceed?: "pause-human" | "fail" | "skip"
}
export type ParamRef = { param: string }
export type ParamCondition =
  | { param: string; is: string | boolean | number }
  | { param: string; in: readonly (string | boolean | number)[] }

export type ModeValue = "off" | "auto" | "always"
export type ModeInput = ModeValue | ParamRef

export type OutwardAction =
  | "pr.create"
  | "pr.update"
  | "pr.reply"
  | "pr.review"
  | "pr.merge-own"
  | "jira.write-back"
  | "worktree.cleanup"
  | "task.wake"

export type DeterministicEdgeFact =
  | "gate.approved"
  | "gate.changes-requested"
  | "gate.skipped"
  | "suite.passed"
  | "suite.failed"
  | "suite.incomplete"
  | "reviews.clear"
  | "reviews.blocking"
  | "publish.done"
  | "publish.declined"
  | "always"

export type SourceSpan = { file: string; startLine: number; endLine: number }

export type FactoryParameterChoice = {
  value: string
  label?: string
  icon?: string
  description?: string
}

/** Where a parameter appears in the stage panel, and the older keys it replaces. */
export type FactoryParameterMeta = {
  stage?: string
  group?: string
  supersededBy?: readonly string[]
}

export type FactoryParameterDef = FactoryParameterMeta &
  (
    | {
        id: string
        type: "enum"
        choices: readonly FactoryParameterChoice[]
        default: string
        label?: string
        description?: string
        scope: "task" | "preset"
        locked: boolean
        advanced: boolean
        span?: SourceSpan
      }
    | {
        id: string
        type: "boolean"
        default: boolean
        label?: string
        description?: string
        scope: "task" | "preset"
        locked: boolean
        advanced: boolean
        span?: SourceSpan
      }
    | {
        id: string
        type: "number"
        default: number
        min?: number
        max?: number
        step?: number
        label?: string
        description?: string
        scope: "task" | "preset"
        locked: boolean
        advanced: boolean
        span?: SourceSpan
      }
    | {
        id: string
        type: "string"
        default: string
        maxLength?: number
        pattern?: string
        label?: string
        description?: string
        scope: "task" | "preset"
        locked: boolean
        advanced: boolean
        span?: SourceSpan
      }
  )

export type FactoryBuiltinCheckUse =
  | "project-checks"
  | "qlty"
  | "betterleaks"
  | "osv-scanner"
  | "zizmor"
  | "opengrep"
  | "sonar"
  | "tla-ts"

export type FactoryCheckCommon = {
  id: string
  label?: string
  required: boolean
  timeoutSeconds: number
  onUnavailable: "recover" | "warn" | "fail"
  onFail: "loop-to-implement" | "evidence-only"
  when?: WhenCondition
  whenChanged?: readonly string[]
  cleanup?: readonly string[]
  /** A false value or parameter turns the step off; it records `not-needed` without running. */
  enabled?: boolean | ParamRef
  span?: SourceSpan
}

export type FactorySuiteStep =
  | (FactoryCheckCommon & {
      kind: "builtin"
      use: FactoryBuiltinCheckUse
      mode?: ModeInput
      with?: {
        mode?: "structure" | "duplication"
        failOnNew?: boolean
        command?: string
        projectFile?: string
      }
    })
  | (FactoryCheckCommon & {
      kind: "custom"
      run: string
      cwd: string
      since?: "base" | string
      localTools?: readonly string[]
    })
  | (FactoryCheckCommon & {
      kind: "component"
      component: ComponentRef
      with?: Readonly<Record<string, string | boolean | number>>
      resultFormat: ComponentResultFormat
      onSlice: boolean
    })

export type FactorySuiteDef = {
  parallel?: boolean
  concurrency?: { max: number }
  id: string
  label?: string
  description?: string
  base?: string | ParamRef
  steps: readonly FactorySuiteStep[]
}

export type FactoryReviewDef = {
  id: string
  kind: "independent" | "security" | "design" | "second-opinion" | "code" | "command"
  component?: ComponentRef
  label?: string
  mode?: ModeInput
  when?: WhenCondition
  point?: "plan" | "change"
  points?: { plan?: "off" | "risky" | "always"; change?: "off" | "risky" | "always" }
  worker?: string
  /** The role the reviewer runs on, or a parameter naming one. */
  uses?: FactoryRoleId | ParamRef
  briefFile?: string
  isolation: "auto" | "read-only-worktree" | "read-only-copy"
  familyConstraint: "different-family" | "any"
  fallbackOtherwise: "fresh-session" | "not-run" | "block"
  required: boolean
  writes: "none" | "tests-and-docs"
  blockingSeverities?: readonly FindingSeverity[]
  recheck: "failed-only" | "full"
  timeoutSeconds?: number
}

export type FactoryGateDef = {
  id: string
  when?: string
  prompt: string
  outputs: string
  kind: "approve" | "publish" | "choice"
  final: boolean
  skipWhen?: ParamCondition
  action?: OutwardAction
  span?: SourceSpan
}

export type FactoryEdgeDef = {
  stage: string
  when?: string
  fact?: DeterministicEdgeFact
  gate?: string
  span?: SourceSpan
}

export type FactoryStageDef = {
  when?: WhenCondition
  guardrails?: StageGuardrails
  id: string
  displayName: string
  description?: string
  worker: string
  inputs?: string
  outputs?: string
  promptFile?: string
  promptInline?: string
  scope?: {
    start: readonly FactoryEdgeDef[]
    stages: Readonly<Record<string, FactoryStageDef>>
    stageOrder: readonly string[]
  }
  gates: Readonly<Record<string, FactoryGateDef>>
  gateOrder: readonly string[]
  to: readonly FactoryEdgeDef[]
  surface: StageSurface
  stepProjection: LegacyStepProjection | null
  icon?: string
  usesOverride?: FactoryRoleId
  runner: "ql/local-cli" | "ql/local-shell" | string
  questions: "off" | "ask" | "non-blocking"
  session: {
    start: "inherit" | "continue" | "same" | "fresh" | ParamRef
    writes: "none" | "workspace"
  }
  loop: {
    maxRounds: number | null
    onBlocked: "handback" | "ask" | "stop"
  }
  memory: MemoryStagePolicy
  planSections?: readonly PlanSectionEdit[]
  buildBlocks?: readonly BuildBlockId[]
  whileBuilding?: {
    onSlice?: readonly (CheckBlockId | ComponentRef)[]
    onTurnEnd?: readonly (CheckBlockId | ComponentRef)[]
    /** The checks above run only while this condition holds. */
    when?: ParamCondition
  }
  verifyBlocks?: readonly VerifyBlockId[]
  /** Stage component this stage instantiates (data schema + Tier 1/2 renderer resolve through it). */
  component?: ComponentRef
  suite?: string
  parallel?: readonly string[]
  concurrencyMax?: number
  span?: SourceSpan
}

export type FactoryWorkerDef = {
  id: string
  workerRole: OfsWorkerRole
  uses?: FactoryRoleId
  pin?: WorkerBindingSpec
  allowOverride: boolean
  fallback?: readonly WorkerFallbackEntry[]
  smallChangeRole?: FactoryRoleId
  subagentRole?: FactoryRoleId
  readOnly: boolean
  permissionMax?: PermissionCeiling
  instructionsFile: string
}

export type AutomationPolicy = {
  dispatchMode?: "run-log" | "task"
  delta?: Partial<Record<"heads" | "builds" | "comments" | "approvals", boolean>>
  minPlanLeftPercent?: number
  timeoutSeconds?: number
  prPolicy?: {
    ownPrs?: {
      push?: "confirm" | "auto"
      reply?: "confirm" | "auto"
      merge?: "never" | "confirm" | "when-approved"
    }
    teammatePrs?: { review?: "draft" | "auto"; push?: "never"; merge?: "never" }
  }
  escalations?: { mode: "runs-inbox"; on?: readonly string[] }
}
export type FactoryAutomationDef = AutomationPolicy & {
  repositories?: readonly string[]
  id: string
  enabledInDefinition: boolean
  target: { kind: "stage"; stage: string } | { kind: "worker"; worker: string }
  triggers: ReadonlyArray<{
    provider: string
    event: string
    filter?: Readonly<Record<string, unknown>>
    schedule?: { name?: string; cronUtc: string }
  }>
  eventsVia?: { via: "polling" | "local-listener"; intervalSeconds: number }
  missed: "coalesce" | "skip"
  maxLatenessSeconds?: number
  overlap: "skip" | "queue-one"
  pullRequests?: "authored-by-me" | "all-open"
  dedupeKey?: readonly (
    | "forge"
    | "repository"
    | "pull-request"
    | "event"
    | "head"
    | "delivery-id"
  )[]
  dedupeAgainst?: readonly ("standard-pr-watch" | "claude-scheduled-tasks" | "forge-webhook")[]
  taskMode: "none" | "link-existing" | "create"
  grants: readonly OutwardAction[]
  worktreeCleanup?: {
    when: "never" | "merged"
    requireClean: true
    requireOwned: true
    requireInactive: true
  }
  automationFile: string
}

export type FactoryPrPolicy = {
  forge: "github" | "bitbucket"
  target?: string | ParamRef
  draft?: boolean
  mode?: "draft" | "ready" | ParamRef
  autoMerge?: "never"
  writing?: { maxWords?: number; firstPerson?: boolean; noEmDash?: boolean }
  text?: {
    skill?: string
    voice?: "first-person-singular" | "neutral"
    titleMaxLength?: number
    bodyMaxWords?: number
    checksSummary?: "one-line-per-check" | "table" | "none"
    visuals?: "required-when-visible" | "optional" | "none"
  }
  media?: {
    mode: "none" | "forge-upload" | "asset-branch"
    branch?: string
    scale?: 1 | 2
    cleanupLocal: true
  }
  reviewers?: { assign: readonly string[]; excludeAuthor: true; min: number }
  requires?: { suites?: readonly string[]; reviews?: readonly string[]; finalTree: true }
  create?: { gate: string; confirm: "per-run" }
  merge: "never" | "own-on-request"
  watch?: { mode: boolean | ParamRef; wake: boolean }
}

export type FactoryJiraPolicy = {
  projects?: readonly string[]
  read: "off" | "on-link"
  writeBack?: {
    mode: "off" | "manual"
    include: readonly ("summary" | "decisions" | "acceptance" | "release-note" | "pr-link")[]
  }
}

export type FactoryDiagnostic = {
  severity: "error" | "warning"
  code: string
  message: string
  file: string
  line?: number
  column?: number
  hint?: string
}

export type FactorySpec = AutomationPolicy & {
  id: string
  schemaVersion: typeof OFS_SCHEMA_VERSION
  profile: typeof QL_FACTORY_PROFILE
  name: string
  description?: string
  builtIn: boolean
  /** Present when factory uses a thin overlay (`blueprint.extends: ql/standard` + `x-qualitylayer.requires: "^1"`). */
  extendsRef?: string
  extendsRequires?: string
  relDir: string | null
  kind: "task" | "review" | "automation"
  category?: string
  icon?: string
  taskTypes: readonly ("feature" | "bugfix")[]
  baseBranch?: string
  workspace: {
    mode: "launch-choice" | "checkout" | "branch" | "worktree"
    locked: boolean
    branchTemplate: string
    worktreeRoot?: string
    cleanup?: {
      when: "never" | "merged"
      requireClean: true
      requireOwned: true
      requireInactive: true
    }
  }
  permissions?: { max?: PermissionCeiling; unattendedMax: PermissionCeiling }
  repositories: ReadonlyArray<{
    owner: string
    name: string
    codeForge?: string
    deferred?: boolean
  }>
  parameters: Readonly<Record<string, FactoryParameterDef>>
  suites: Readonly<Record<string, FactorySuiteDef>>
  reviews: Readonly<Record<string, FactoryReviewDef>>
  pr?: FactoryPrPolicy
  jira?: FactoryJiraPolicy
  blueprint: {
    foreman: string
    start: readonly FactoryEdgeDef[]
    stages: Readonly<Record<string, FactoryStageDef>>
    stageOrder: readonly string[]
  }
  workers: Readonly<Record<string, FactoryWorkerDef>>
  automations: Readonly<Record<string, FactoryAutomationDef>>
  scorers: readonly { slug: string; name: string; file: string; samplingRate: number }[]
  benchmarks: readonly { slug: string; name: string; file: string; taskCount: number }[]
  /** Every component resolved by this factory, keyed by ComponentRef with pinned content digest. */
  components: Readonly<
    Record<string, { origin: ComponentOrigin; kind: CatalogKind; version: string; digest: string }>
  >
  preservedFiles: readonly string[]
  diagnostics: readonly FactoryDiagnostic[]
  valid: boolean
}

// ---------------------------------------------------------------------------
// 6. Immutable Pin, Execution Journal, Telemetry & Insights (OFS §3)
// ---------------------------------------------------------------------------

export type CandidateProofDigest = {
  baseSha: string
  headSha: string
  indexDigest: string
  workingTreeDigest: string
  untrackedDigest: string
  toolConfigDigest: string
  combinedDigest: string
}

export type GateKey = {
  runId: string
  attemptId: string
  gateId: string
  revisionDigest: string
  candidateDigest: string | null
}

export type StageAttemptStatus =
  | "not-needed"
  | "queued"
  | "running"
  | "waiting-human"
  | "blocked-recovery"
  | "passed"
  | "failed"
  | "incomplete"
  | "skipped"
  | "cancelled"

export type ReviewFindingClass = "unambiguous" | "ambiguous"

export type StageAttemptRecord = {
  attemptId: string
  scopeFrameId: string
  stageId: string
  stageLabel: string
  surface: StageSurface
  visit: number
  reason?: string
  status: StageAttemptStatus
  workerId: string
  resolvedAgent: NativeAgent | null
  resolvedModel: string
  sessionId: string | null
  sessionMode: "reused-live" | "resumed" | "cold-start" | "shell-only"
  startedAt: number
  endedAt: number | null
  durationMs: number | null
  candidate: CandidateProofDigest | null
  gates: ReadonlyArray<{
    gateId: string
    kind: FactoryGateDef["kind"]
    state: "pending" | "approved" | "changes-requested" | "skipped" | "declined" | "done"
    revisionDigest: string
    decidedAt?: number
    decidedBy?: "app" | "cli" | "parameter"
  }>
  telemetry: {
    inputTokens: number
    outputTokens: number
    estimatedUsd: number | null
    checkOutcomes: Readonly<Record<string, CheckOutcome>>
    memoryLessonHits: readonly string[]
    unambiguousFindings: number
    ambiguousFindings: number
  }
  evidenceRefs: readonly string[]
  /** Structured check & command-review records executed in this attempt. */
  checkRecords?: readonly ComponentCheckRecord[]
  transitionTaken?: { to: string; fact?: DeterministicEdgeFact; reason: string }
  recoveryAction?: {
    label: string
    action: "retry-check" | "reconnect-tool" | "resume-worker" | "resolve-role"
  }
  error?: string
}

export type AutomationRun = FactoryRef & {
  dispatchMode: "run-log"
  runId: string
  automationId: string
  createdAt: number
  updatedAt: number
  status: "completed" | "failed" | "waiting-human" | "paused"
  title: string
  prs: readonly {
    repository: string
    number: number
    headSha: string
    build: string
    approval: string
    changes: readonly string[]
    own: boolean
  }[]
  escalations: readonly { question: string; repository?: string; number?: number }[]
  denied: readonly string[]
}
export type FactoryRunRow = Pick<
  ResolvedFactoryRun,
  | "runId"
  | "factoryId"
  | "projectId"
  | "checkoutId"
  | "taskSlug"
  | "createdAt"
  | "updatedAt"
  | "status"
  | "trigger"
  | "attempts"
  | "gitHeadAtStart"
  | "executingAttemptId"
  | "returnBudgetsUsed"
  | "executingStageId"
  | "factoryName"
> &
  Partial<ResolvedFactoryRun> & {
    automationRun?: AutomationRun
    projectName?: string
    taskId?: string | null
    title?: string
    stage?: string
    waitingOnHuman?: boolean
  }

export type ResolvedFactoryRun = {
  reducerVersion: 1
  /** Distinguishes component-aware pins (`pinFormat: 2`) from legacy component-free pins; fails closed on old readers. */
  pinFormat: 2
  runId: string
  projectId: string
  checkoutId: string
  taskSlug: string | null
  factoryId: string
  factoryName: string
  definitionDigest: string
  gitHeadAtStart: string | null
  dirtyFactoryFiles: readonly string[]
  trigger:
    | {
        kind: "manual"
        by: "app" | "cli" | "board" | "issue"
        boardCardId?: string
        issueRef?: string
      }
    | { kind: "automation"; automationId: string; eventKey: string; coalescedCount: number }
  parameters: Readonly<
    Record<
      string,
      {
        value: string | boolean | number
        origin: "launch" | "overlay" | "factory" | "import" | "default"
      }
    >
  >
  bindings: Readonly<Record<string, LocalRoleBinding>>
  pinnedSpec: FactorySpec
  scopeStack: ReadonlyArray<{ frameId: string; scopeStageId: string | null; workerId: string }>
  revision: number
  executingStageId: string | null
  executingAttemptId: string | null
  returnBudgetsUsed: Readonly<Record<string, number>>
  budgetEpoch: number
  status:
    | "starting"
    | "running"
    | "waiting-human"
    | "blocked-recovery"
    | "paused"
    | "completed"
    | "failed"
    | "cancelled"
  attempts: readonly StageAttemptRecord[]
  createdAt: number
  updatedAt: number
}

export type FactoryStructuralInsight = {
  id: string
  kind:
    | "check-after-expensive-stage"
    | "recurring-memory-lesson"
    | "high-fix-rounds"
    | "repeated-tool-unavailable"
  factoryId: string
  title: string
  evidenceSummary: string
  runIds: readonly string[]
  targetFile?: string
  lessonId?: string
  dismissed: boolean
  detectedAt: number
}

// ---------------------------------------------------------------------------
// 7. Leaf Attention Extension (Composed ONCE in src/interaction/contracts.ts!)
// ---------------------------------------------------------------------------

export type FactoryAttentionKind = "factory-gate" | "factory-blocked" | "factory-readiness"

export type FactoryAttentionTarget =
  | {
      surface: "factory-stage"
      factoryRunId: string
      stageId: string
      attemptId: string
      gateId?: string
      itemId?: string
    }
  | {
      surface: "factory-readiness"
      projectId: string
      checkoutId: string
      factoryId: string
      workerId?: string
    }

// ---------------------------------------------------------------------------
// 8. Lossless Migration Result (Raw Backup + Shadow Compatibility + Redacted DTO)
// ---------------------------------------------------------------------------

export type MigrationEquivalenceDiff = {
  dimension:
    | "gates"
    | "handover"
    | "reviews"
    | "scans"
    | "models"
    | "pr-watch"
    | "answers-approvals"
    | "launch-memory"
    | "next-edit"
  before: unknown
  after: unknown
  reason: string
}

export type MigrationStatusView = {
  generation: 17
  status: "already-migrated" | "migrated" | "rolled-back" | "skipped-empty" | "conflict"
  migratedAt: number
  customOverridesCount: number
  diffs: readonly MigrationEquivalenceDiff[]
  bannerDismissed: boolean
  error?: string
}

export type MigrationResult = MigrationStatusView & {
  backupFileName: "config.pre-factories.json" | null
  overlayFileName: "standard.override.yaml" | null
  sourceSha256: string | null
}

// ---------------------------------------------------------------------------
// 9. Discovery, Automations & Frozen Cross-Workstream Ports
// ---------------------------------------------------------------------------

export type FactoryDiscoveryEntry = {
  projectId?: string
  checkoutId?: string
  projectName?: string
  id: string
  name: string
  description?: string
  builtIn: boolean
  extendsRef?: string
  kind: FactorySpec["kind"]
  relDir: string | null
  valid: boolean
  errorCount: number
  warningCount: number
  stageCount: number
  triggerSummary: string
  gitShareState: FactoryGitVisibility["overall"]
}

export type LocalAutomationRuntimeState = {
  latestRun?: AutomationRun
  ref: FactoryRef
  automationId: string
  enabledLocally: boolean
  consentedDefinitionDigest: string | null
  consentStale: boolean
  hostRunning: boolean
  nextRunAt: number | null
  timezone: string
  lastTickAt: number | null
  lastOutcome:
    | "idle"
    | "no-op"
    | "dispatched"
    | "coalesced-sleep"
    | "failed"
    | "paused"
    | "blocked-consent"
    | "suppressed-overlap"
  noOpCountSinceLastDispatch: number
  missedTicksCoalesced: number
  expiredSlotsSkipped: number
  lastError?: string
  overlapWarning?: {
    source: ".claude/scheduled_tasks.json" | "legacy-pr-watch"
    detail: string
    resolution: "keep-existing" | "transfer-to-factory"
  }
}

export type FactoryLaunchSelection = {
  ref: FactoryRef
  definitionDigest: string
  overlayRevision: string
  parameters: Readonly<Record<string, string | boolean | number>>
}

export type FactoryDraftPayload = {
  ref: FactoryRef
  baseTreeDigest: string
  files: ReadonlyArray<{ relPath: string; expectedDigest: string | null; content: string }>
}

// ---------------------------------------------------------------------------
// 10. QL Component Protocol v1.0.0 — Render Tree, Bridge, Check Wire & Trust
// ---------------------------------------------------------------------------

export type ComponentOrigin = "builtin" | "local" | "import"
export type ComponentKind = "plan-block" | "check" | "review" | "stage"
export type CatalogKind = ComponentKind | "build-block" | "verify-block" | "skill" | "blueprint"

/** Built-in: `ql/<family>/<name>`; repo-local: `local/<name>`; vendored import: `<alias>/<name>`. */
export type ComponentRef = `ql/${string}` | `local/${string}` | `${string}/${string}`

export type Tier1Primitive =
  | "text"
  | "key-rows"
  | "bullets"
  | "numbered"
  | "table"
  | "cards"
  | "checklist"
  | "diff"
  | "metrics-strip"
  | "diagram"
  | "callout"
  | "fold"
  | "tabs"
  | "gallery"

/** Compile-time tie ensuring PlanCustomSectionFormat and Tier1Primitive never drift. */
export const PLAN_MARKDOWN_FORMATS: readonly (PlanCustomSectionFormat & Tier1Primitive)[] = [
  "text",
  "key-rows",
  "bullets",
  "numbered",
  "table",
  "gallery",
  "fold",
] as const

export type RenderValueFormat =
  | "text"
  | "code"
  | "number"
  | "percent"
  | "duration-ms"
  | "bytes"
  | "date"
  | "file"
  | "state"
export type RenderTone = "neutral" | "info" | "pass" | "warn" | "fail"
export type RenderColumn = {
  label: string
  field: string
  format?: RenderValueFormat
  align?: "start" | "end"
}
export type RenderMetric = {
  label: string
  field: string
  format?: RenderValueFormat
  icon?: string
  tone?: string
}

/** `from` and `when` are RFC 6901 JSON Pointers into `data`; `field` is a key on each item. */
type RenderCommon = { title?: string; when?: string }
export type RenderNode = RenderCommon &
  (
    | { as: "text"; from: string }
    | { as: "key-rows"; from: string; rows?: readonly RenderColumn[] }
    | { as: "bullets" | "numbered"; from: string; field?: string }
    | { as: "table"; from: string; columns: readonly RenderColumn[]; rowId?: string }
    | {
        as: "cards"
        from: string
        card: {
          title: string
          body?: string
          icon?: string
          tone?: string
          meta?: readonly RenderColumn[]
        }
        rowId?: string
      }
    | { as: "checklist"; from: string; item: { label: string; state: string; note?: string } }
    | { as: "diff"; from: string; mode?: "unified" | "split" }
    | { as: "metrics-strip"; from: string; metrics: readonly RenderMetric[] }
    | { as: "diagram"; from: string; syntax?: "mermaid" }
    | { as: "callout"; from: string; tone?: RenderTone; icon?: string }
    | { as: "fold"; label: string; icon?: string; open?: boolean; children: readonly RenderNode[] }
    | {
        as: "tabs"
        tabs: ReadonlyArray<{ label: string; icon?: string; children: readonly RenderNode[] }>
      }
    | { as: "gallery"; from: string; item: { src: string; caption?: string; theme?: string } }
  )

export type ComponentIntentName =
  | "open-file"
  | "open-anchor"
  | "select-item"
  | "stage-feedback-note"
export type ComponentDataSource = "markdown" | "fence" | "file"

export type ComponentRenderSpec =
  | { tier: 1; tree: readonly RenderNode[] }
  | {
      tier: 2
      /** Mandatory static fallback for print, PDF, export, Share, CLI, PR body, approval lock & crash recovery. */
      fallback: readonly RenderNode[]
      height: { initial: number; max: number }
      intents: readonly ComponentIntentName[]
      viewDigest: string
    }

export const COMPONENT_BRIDGE_LIMITS = {
  viewBytes: 512 * 1024,
  hostMessageBytes: 256 * 1024,
  dataBytes: 192 * 1024,
  frameMessageBytes: 8 * 1024,
  frameMessagesPerSecond: 20,
  frameMessageBurst: 40,
  intentsPerSecond: 2,
  runtimeErrorsPerMount: 5,
  minHeight: 48,
  maxHeight: 4000,
} as const

export type ComponentBridgeState = {
  /** Component's own projected data document. NEVER credentials, memory records, raw Plan, or sibling section data. */
  data: unknown
  theme: "light" | "dark"
  reducedMotion: boolean
  readOnly: boolean
  width: number
  tokens: Readonly<Record<`--ql-${string}`, string>>
}

export type ComponentBridgeFromHost =
  | ({
      type: typeof QL_COMPONENT_BRIDGE
      mount: string
      kind: "init"
      seq: number
      component: { id: ComponentRef; version: string; kind: "plan-block" | "stage" }
    } & ComponentBridgeState)
  | ({
      type: typeof QL_COMPONENT_BRIDGE
      mount: string
      kind: "update"
      seq: number
    } & Partial<ComponentBridgeState>)

export type ComponentIntent =
  | { intent: "open-file"; path: string; line?: number }
  | { intent: "open-anchor"; anchor: string }
  | { intent: "select-item"; itemId: string }
  | { intent: "stage-feedback-note"; text: string; itemId?: string }

export type ComponentBridgeFromFrame =
  | {
      type: typeof QL_COMPONENT_BRIDGE
      mount: string
      kind: "ready"
      protocol: typeof QL_COMPONENT_PROTOCOL
    }
  | { type: typeof QL_COMPONENT_BRIDGE; mount: string; kind: "resize"; height: number }
  | { type: typeof QL_COMPONENT_BRIDGE; mount: string; kind: "runtime-error"; message: string }
  | ({ type: typeof QL_COMPONENT_BRIDGE; mount: string; kind: "intent" } & ComponentIntent)

export type FindingSeverity = "critical" | "high" | "medium" | "low" | "info"
export type ComponentResultFormat = typeof QL_CHECK_RESULT_FORMAT | "sarif-2.1.0" | "exit-code"
export type CheckOutcome = "passed" | "failed" | "not-needed" | "unavailable" | "unverified"

export type QlCheckFinding = {
  id: string
  file: string | null
  startLine: number | null
  endLine: number | null
  severity: FindingSeverity
  classification: ReviewFindingClass
  message: string
  suggestion?: string
  ruleId?: string
}

export type QlCheckResult = {
  format?: typeof QL_CHECK_RESULT_FORMAT
  status: "passed" | "failed" | "unavailable" | "not-needed"
  summary: string
  durationMs: number
  tool?: { name: string; version?: string }
  checked?: number
  notChecked?: ReadonlyArray<{ path?: string; reason: string }>
  findings: readonly QlCheckFinding[]
}

export type ComponentCheckRecord = {
  status?: "not-needed"
  stepId: string
  component: ComponentRef | null
  componentDigest: string | null
  point: "slice" | "suite" | "review"
  resultFormat: ComponentResultFormat
  outcome: CheckOutcome
  reason?: string
  exitCode: number | null
  summary: string
  durationMs: number
  findings: readonly QlCheckFinding[]
  findingsDropped: number
  notChecked: ReadonlyArray<{ path?: string; reason: string }>
  candidateDigest: string
}

export type ComponentCapability = "commands" | "view" | "prompt"
export type ComponentTrustState = "builtin" | "allowed" | "needs-consent" | "drifted" | "unresolved"

export type ComponentGrant = {
  kind: "command-set" | "automation" | "tool-map" | "component"
  id: string
  digest: string
  capabilities?: readonly ComponentCapability[]
  grantedAt: number
  summary: string
}

export type ComponentConsentChallenge = {
  challenge: string
  digest: string
  summary: string
  expiresAt: number
}

export type ComponentDescriptor = {
  ref: ComponentRef
  origin: ComponentOrigin
  kind: CatalogKind
  name: string
  version: string
  title: string
  description?: string
  icon?: string
  license: string
  relDir: string | null
  digest: string
  capabilities: readonly ComponentCapability[]
  trust: ComponentTrustState
  render?: {
    tier: 1 | 2
    primitives: readonly Tier1Primitive[]
    intents: readonly ComponentIntentName[]
  }
  dataSource?: ComponentDataSource
  params: Readonly<Record<string, FactoryParameterDef>>
  import?: { alias: string; source: string; commit: string }
  usedBy: readonly string[]
  gitShareState: FactoryGitVisibility["overall"]
  valid: boolean
  diagnostics: readonly FactoryDiagnostic[]
}

export type ComponentSectionView = {
  component: ComponentRef
  componentDigest: string
  title: string
  render: ComponentRenderSpec
  data: unknown | null
  fallbackMarkdown: string
  readOnly: boolean
}

export type ComponentDraftPayload = {
  scope: ComponentScope
  name: string
  baseTreeDigest: string | null
  files: ReadonlyArray<{ relPath: string; expectedDigest: string | null; content: string }>
}

/** Browser client for components & challenge-backed human consent (WS3 `ui/api-components.ts`, WS2 `server/component-*.ts`). */
export interface ComponentBrowserApi {
  list(scope: ComponentScope): Promise<{ components: ComponentDescriptor[]; catalogDigest: string }>
  get(
    scope: ComponentScope,
    ref: ComponentRef,
  ): Promise<{ descriptor: ComponentDescriptor; files: readonly string[]; example: unknown | null }>
  validateDraft(draft: ComponentDraftPayload): Promise<{
    valid: boolean
    diagnostics: readonly FactoryDiagnostic[]
    descriptor?: ComponentDescriptor
  }>
  /** view.html from pinned run closure or disk preview, bundled with protocol/bridge-client.js. Zero external fetches. */
  componentView(
    scope: ComponentScope,
    ref: ComponentRef,
    runId?: string,
  ): Promise<{ html: string; client: string; viewDigest: string }>
  preview(
    scope: ComponentScope,
    ref: ComponentRef,
    data: unknown,
  ): Promise<ComponentSectionView & { diagnostics: readonly FactoryDiagnostic[] }>
  grants(scope: ComponentScope): Promise<{ epoch: number; grants: readonly ComponentGrant[] }>
  prepareConsent(
    scope: ComponentScope,
    input: {
      kind: ComponentGrant["kind"]
      id: string
      digest: string
      capabilities?: readonly ComponentCapability[]
      expectedEpoch: number
    },
  ): Promise<ComponentConsentChallenge>
  confirmConsent(
    scope: ComponentScope,
    input: { challenge: string; digest: string; expectedEpoch: number },
  ): Promise<{ grant: ComponentGrant; epoch: number }>
  revokeGrant(
    scope: ComponentScope,
    input: { kind: ComponentGrant["kind"]; id: string; digest: string; expectedEpoch: number },
  ): Promise<{ epoch: number }>
}

/** Frozen HTTP REST client contract (WS3 `ui/api-factories.ts`, served by WS2 `server/factory-*.ts`). */
export interface FactoryBrowserApi {
  list(
    projectId: string,
    checkoutId?: string,
  ): Promise<{ checkoutId: string; factories: FactoryDiscoveryEntry[]; defaultFactory: string }>
  get(
    ref: FactoryRef,
  ): Promise<{ spec: FactorySpec; readiness: FactoryTeammateReadiness; treeDigest: string }>
  validateDraft(
    draft: FactoryDraftPayload,
  ): Promise<{ valid: boolean; diagnostics: readonly FactoryDiagnostic[]; spec?: FactorySpec }>
  readiness(ref: FactoryRef): Promise<FactoryTeammateReadiness>
  readFile(
    ref: FactoryRef,
    relPath: string,
  ): Promise<{ content: string; digest: string; files: readonly string[] }>
  commitDraft(draft: FactoryDraftPayload): Promise<
    | { saved: true; treeDigest: string; spec: FactorySpec; gitVisibility: FactoryGitVisibility }
    | {
        conflict: true
        conflicts: ReadonlyArray<{ relPath: string; diskDigest: string; diskContent: string }>
      }
  >
  applyGitignorePatch(
    ref: FactoryRef,
    expectedGitignoreDigest: string | null,
  ): Promise<{ applied: true; gitVisibility: FactoryGitVisibility }>
  saveStandardOverlay(input: {
    scope?: "personal" | "project"
    projectId?: string
    checkoutId?: string
    expectedRevision: string
    parameters: Readonly<Record<string, string | boolean | number>>
  }): Promise<{ saved: true; revision: string; spec: FactorySpec }>
  resetStandardOverlay(input?: {
    scope?: "personal" | "project"
    projectId?: string
    checkoutId?: string
    expectedRevision?: string
  }): Promise<{ revision: string; spec: FactorySpec }>
  copyOrEjectToProject(
    ref: FactoryRef,
    targetName: string,
    mode: "copy" | "eject",
    overwrite?: boolean,
  ): Promise<{ factoryId: string; files: readonly string[]; gitVisibility: FactoryGitVisibility }>
  components: ComponentBrowserApi
  runs(
    ref: FactoryRef,
  ): Promise<{ runs: readonly FactoryRunRow[]; insights: readonly FactoryStructuralInsight[] }>
  dismissInsight(ref: FactoryRef, insightId: string): Promise<{ dismissed: true }>
  automations(ref: FactoryRef): Promise<{ items: readonly LocalAutomationRuntimeState[] }>
  setAutomationEnabled(
    ref: FactoryRef,
    automationId: string,
    enabled: boolean,
    definitionDigest: string,
  ): Promise<LocalAutomationRuntimeState>
  testTrigger(
    ref: FactoryRef,
    automationId: string,
    sampleEvent?: Readonly<Record<string, unknown>>,
  ): Promise<{
    matched: boolean
    targetStage: string | null
    path: readonly string[]
    wouldDispatch: boolean
    summary: string
  }>
  migrationStatus(): Promise<MigrationStatusView>
  dismissMigrationBanner(): Promise<{ dismissed: true }>
  retryMigration(): Promise<MigrationStatusView>
}
