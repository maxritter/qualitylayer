// Frozen v16 wire & domain contract:
// - Open Factory Spec v0.2.0 + x-qualitylayer profile 1 (Profile v1.0.0)
// - QL Component Protocol v1.0.0 (protocol: 1, bridge: ql:component-v1, checks: ql-check-result/v1)
// Pure types + import-free constants only. Zero server/Node imports — safe for CLI, server, browser UI & demo.

import type { NativeAgent } from "./core/agents/ids.ts"
import type { EffortChoice } from "./core/config-values.ts"
import type { MemoryKeptList } from "./memory-contracts.ts"

export const OFS_SCHEMA_VERSION = "0.2.0" as const
export const QL_FACTORY_PROFILE = 1 as const
export const QL_COMPONENT_PROTOCOL = 1 as const
export const QL_COMPONENT_BRIDGE = "ql:component-v1" as const
export const QL_CHECK_RESULT_FORMAT = "ql-check-result/v1" as const
export const STANDARD_FACTORY_ID = "ql/standard" as const
export const FACTORIES_REPO_DIR = ".qualitylayer/factories" as const
/** The person's own factories, for every repository, as people read the path. */
export const PERSONAL_FACTORIES_DIR = "~/.qualitylayer/factories" as const
export const COMPONENTS_REPO_DIR = ".qualitylayer/components" as const
export const PAGES_REPO_DIR = ".qualitylayer/pages" as const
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
  /**
   * A personal factory's folder inside QualityLayer's home, or its draft's: the `local/` components
   * are the ones in there, never the repository's.
   */
  personal?: string
}

export type StageSurface = "plan" | "build" | "checks" | "reviews" | "verify" | "stage"

export type LegacyStepProjection = "plan" | "implement" | "verify"

// ---------------------------------------------------------------------------
// 2. 5-Family Composable Building Blocks & PlanSectionEdit
// ---------------------------------------------------------------------------

/** Sections every Plan keeps, each at its own place. */
type UnomittablePlanSlotId =
  | "your-turn"
  | "approve"
  | "your-request"
  | "summary"
  | "decided-with-you"
  | "prerequisites"
  | "reviews"
  | "added-while-building"
  | "read-the-plan"

/** Sections that stay at their own place; a factory may leave some of them out. */
type ImmovablePlanSlotId =
  | UnomittablePlanSlotId
  | "success-measure"
  | "decisions-made-for-you"
  | "technical"
  | "current-system"
  | "data-and-interfaces"
  | "engineering-decisions"
  | "assumptions"

export type PlanBuiltinSlotId =
  | ImmovablePlanSlotId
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

/** What the stage at work may do with lessons (core/factory-runtime/memory-policy.ts). */
export type EffectiveMemoryPolicy = {
  canReadProject: boolean
  canReadPersonal: boolean
  canCapture: boolean
  canMaintain: boolean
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
  /** Empty leaves it to the agent's own settings. */
  effort?: EffortChoice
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
  /** The chosen agent that is missing here, when `resolvedAgent` takes its place. */
  standsInFor?: NativeAgent
  reason?: string
  remediation?: {
    label: string
    action: "map-role" | "setup-agent" | "choose-factory" | "approve-fallback"
    targetRole?: FactoryRoleId
    targetAgent?: NativeAgent
    /** An agent on this computer that can take the role instead. */
    switchTo?: NativeAgent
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
  gitignoreDigest?: string | null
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
  /** The kind of task, in the words `task start --type` takes. */
  type?: "feature" | "bug"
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
  | "regression-test"

export type FactoryCheckCommon = {
  id: string
  label?: string
  required: boolean
  timeoutSeconds: number
  onUnavailable: "recover" | "warn" | "fail"
  onFail: "loop-to-implement" | "evidence-only"
  when?: WhenCondition
  whenChanged?: readonly string[]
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
  familyConstraint: "different-family" | "any"
  fallbackOtherwise: "fresh-session" | "not-run" | "block"
  required: boolean
  writes: "none" | "tests-and-docs"
  blockingSeverities?: readonly FindingSeverity[]
  recheck: "failed-only" | "full"
  /** Its reviewer looks at the running product. */
  needs?: "environment"
}

/** One part of the running product, started in the order of the file. */
export type FactoryEnvironmentPart = {
  id: string
  /** The command that runs it; none for one that is only looked at, such as a tunnel. */
  run?: string
  /** From the task's checkout; one that starts with `../`, and any of a shared part, from the project's own. */
  folder: string
  /** The address that answers once it is ready. */
  ready: string
  timeoutSeconds: number
  /** Only a shared part has one of its own; every other gets a free one per task. */
  port?: number
  /** The address to look at. */
  open: string
  /** One for everything on this computer, and never stopped. */
  shared: boolean
  /** It takes up a changed tree by itself. */
  reloads: boolean
}

/** The running product, declared once for the stages and reviews that need it. */
export type FactoryEnvironmentDef = {
  /** Files Git ignores that a new worktree lacks, copied from the project's own checkout. */
  copy: readonly string[]
  parts: readonly FactoryEnvironmentPart[]
  /** How to sign in: a command that prints a token, an address to open. Told, never run. */
  signIn?: { run?: string; open?: string }
}

export type FactoryGateDef = {
  id: string
  when?: string
  prompt: string
  outputs: string
  kind: "approve" | "publish"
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
  /** One of several ways in words: whoever finishes the stage names the one it takes. */
  choice?: true
  span?: SourceSpan
}

/** A stage's page as its author wrote it: a Markdown outline and the place it was found in. */
export type StagePage = {
  /** `pages/plan.md` in the factory, `.qualitylayer/pages/plan.md`, or `~/.qualitylayer/pages/plan.md`. */
  file: string
  from: "factory" | "repository" | "person"
  text: string
}

/** Where a page lies that applies to every factory without one of its own. */
export type SharedPlace = Exclude<StagePage["from"], "factory">
export type SharedPageView = {
  surface: "plan" | "build" | "verify"
  place: SharedPlace
  file: string
  /** The page on disk and its digest; null while there is none. */
  text: string | null
  digest: string | null
}
export type SharedPageWrite = {
  surface: SharedPageView["surface"]
  place: SharedPlace
  /** Null removes the file. */
  text: string | null
  expectedDigest: string | null
}

/** A shared page a task did not take, because of the error in this line. */
export type SkippedPage = { file: string; line: number; message: string }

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
  /** The stage whose own checks or reviews these are: written there as `checks` or `reviewed_by`. */
  partOf?: string
  gates: Readonly<Record<string, FactoryGateDef>>
  gateOrder: readonly string[]
  to: readonly FactoryEdgeDef[]
  surface: StageSurface
  stepProjection: LegacyStepProjection | null
  icon?: string
  runner: "ql/local-cli" | "ql/local-shell" | string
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
  /** The stage's own page, for a plan, build or verify stage; without one the page is Standard's. */
  page?: StagePage
  /** No page is drawn at this stage's gate: the person reads its output. */
  noPage?: true
  /** The person's own build blocks this stage lists; QualityLayer ships none. */
  buildBlocks?: readonly ComponentRef[]
  verifyBlocks?: readonly ComponentRef[]
  /** Stage component this stage instantiates (data schema + Tier 1/2 renderer resolve through it). */
  component?: ComponentRef
  suite?: string
  /** Rounds only: the command that prints what is open for this stage; nothing printed, nothing to do. */
  work?: string
  parallel?: readonly string[]
  /** Every review of this stage, and its agent, look at the running product. */
  needs?: "environment"
  span?: SourceSpan
}

export type FactoryWorkerDef = {
  id: string
  workerRole: OfsWorkerRole
  uses?: FactoryRoleId
  pin?: WorkerBindingSpec
  allowOverride: boolean
  fallback?: readonly WorkerFallbackEntry[]
  readOnly: boolean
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
    teammatePrs?: {
      review?: "draft" | "auto"
      approve?: "never" | "auto"
      push?: "never"
      merge?: "never"
    }
  }
  /** Rounds only: commands the agent may have run by name, with the person's sign-ins. */
  commands?: Readonly<Record<string, string>>
  /** Rounds only: folders in the home (`~/.bun`) its tools need; the rest of the home is closed. */
  read?: readonly string[]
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
    schedule?: { name?: string; cron: string }
  }>
  /** The GitHub logins whose acts start it; without them only the person signed in to `gh`. */
  from?: readonly string[]
  missed: "coalesce" | "skip"
  maxLatenessSeconds?: number
  overlap: "skip" | "queue-one"
  pullRequests?: "authored-by-me" | "all-open"
  dedupeAgainst?: readonly ("standard-pr-watch" | "claude-scheduled-tasks" | "forge-webhook")[]
  automationFile: string
}

/** A command of the project asked once the builds are green, or after the merge (core/ship/pr-gates.ts). */
export type FactoryPrGate = { label?: string; run: string; after: "builds" | "merge" }

export type FactoryPrPolicy = {
  forge: "github" | "bitbucket"
  target?: string | ParamRef
  draft?: boolean
  mode?: "draft" | "ready" | ParamRef
  writing?: { maxWords?: number; firstPerson?: boolean; noEmDash?: boolean }
  text?: {
    voice?: "first-person-singular" | "neutral"
    titleMaxLength?: number
    bodyMaxWords?: number
  }
  reviewers?: { assign: readonly string[]; excludeAuthor: true; min: number }
  create?: { gate: string; confirm: "per-run" }
  merge: "never" | "own-on-request"
  watch?: {
    mode: boolean | ParamRef
    gates?: Readonly<Record<string, FactoryPrGate>>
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

/** `skills/<name>/SKILL.md` of a factory. */
export type FactorySkill = { name: string; description: string; file: string }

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
  /** `runs: background`: an agent works through it alone. Nothing asks the person, and the App lists it under Runs only. */
  background?: true
  icon?: string
  taskTypes: readonly ("feature" | "bugfix")[]
  baseBranch?: string
  /** The time zone its schedules are written in, such as Europe/Berlin; UTC without one. */
  timezone?: string
  /** Runs once in a fresh copy of the repository, before an agent works there. */
  setup?: string
  /** The factory's own commands, by the name a stage's `checks` use. */
  commands?: Readonly<Record<string, string>>
  /** Know-how in the factory's folder that an agent opens when it needs it. */
  skills?: readonly FactorySkill[]
  repositories: ReadonlyArray<{
    owner: string
    name: string
    codeForge?: string
    deferred?: boolean
  }>
  parameters: Readonly<Record<string, FactoryParameterDef>>
  suites: Readonly<Record<string, FactorySuiteDef>>
  reviews: Readonly<Record<string, FactoryReviewDef>>
  environment?: FactoryEnvironmentDef
  pr?: FactoryPrPolicy
  blueprint: {
    foreman: string
    start: readonly FactoryEdgeDef[]
    stages: Readonly<Record<string, FactoryStageDef>>
    stageOrder: readonly string[]
  }
  workers: Readonly<Record<string, FactoryWorkerDef>>
  automations: Readonly<Record<string, FactoryAutomationDef>>
  /** Every component resolved by this factory, keyed by ComponentRef with pinned content digest. */
  components: Readonly<
    Record<string, { origin: ComponentOrigin; kind: CatalogKind; version: string; digest: string }>
  >
  preservedFiles: readonly string[]
  diagnostics: readonly FactoryDiagnostic[]
  valid: boolean
}

// ---------------------------------------------------------------------------
// 6. Immutable Pin, Execution Journal & Telemetry (OFS §3)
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
    /** The person's words when they sent the stage back. */
    remark?: string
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
  /** What a stage of the factory's own produced, in Markdown, as its page shows it. */
  output?: string
  /** What the round's agent used for this stage, as it reported it itself; all its tries together. */
  usage?: AgentUsage
  /** Structured check & command-review records executed in this attempt. */
  checkRecords?: readonly ComponentCheckRecord[]
  /** Reviews handed to a fresh reviewer in this attempt; each verdict lands in `checkRecords`. */
  reviewAssignments?: readonly FactoryReviewAssignment[]
  transitionTaken?: { to: string; fact?: DeterministicEdgeFact; reason: string }
  recoveryAction?: {
    label: string
    action: "retry-check" | "reconnect-tool" | "resume-worker" | "resolve-role"
  }
  error?: string
}

/** One review of a stage in a fresh reviewer's hands: `qualitylayer verdict <id> …` records under `id`. */
export type FactoryReviewAssignment = {
  id: string
  reviewId: string
  briefFile: string
  /** The code the reviewer was handed; a verdict on other code asks for a new review. */
  candidateDigest: string
  at: number
  /** Another agent than the one at work runs it, started by QualityLayer; absent for a helper. */
  by?: NativeAgent
  /** The tree each part of the running product ran on: `api 1a2b3c4, panel 9f8e7d6`. */
  ranOn?: string
}

export type AutomationRun = FactoryRef & {
  hasPage?: true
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
    /** Its task was archived, so it is closed wherever it stood. */
    archived?: true
    /** What each finished stage took: the agents' working time and every token they used. */
    stageUsage?: Readonly<Record<string, FactoryStageUsage>>
    /** The same for the whole run, with what fell between its stages. */
    usage?: FactoryStageUsage
  }

/** `cached` is the part of `tokens` read again from the model's cache, which costs a fraction. */
export type FactoryStageUsage = { ms: number; tokens: number; cached: number; output?: number }

/** Tokens and time of one headless agent: `fresh` is input the cache did not hold. */
export type AgentUsage = { fresh: number; cached: number; output: number; ms: number }

export type ResolvedFactoryRun = {
  reducerVersion: 1
  /** Distinguishes component-aware pins (`pinFormat: 2`) from legacy component-free pins; fails closed on old readers. */
  pinFormat: 2
  runId: string
  projectId: string
  checkoutId: string
  taskSlug: string | null
  /** What the task is, as of the run's last move: it can change while the task is planned. */
  taskType?: "feature" | "bugfix" | "chat" | "review"
  factoryId: string
  factoryName: string
  definitionDigest: string
  /**
   * The digest of the factory's own files as they were at the start.
   * Until version 18: absent in runs that started before 16.1.1.
   */
  filesDigest?: string
  gitHeadAtStart: string | null
  dirtyFactoryFiles: readonly string[]
  trigger:
    | {
        kind: "manual"
        by: "app" | "cli" | "board" | "issue"
        boardCardId?: string
        issueRef?: string
      }
    | {
        kind: "automation"
        automationId: string
        eventKey: string
        coalescedCount: number
        /** The state of the repository a round's commands ran at: the person's yes to its trigger. */
        commandsFrom?: { head: string | null; edited: boolean; at: number }
      }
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
  /**
   * The factory's own words as they were at the start: stage, worker and review texts by file path,
   * and the prompts of the components it names by ref. Briefs read these, never the live files.
   */
  pinnedTexts?: Readonly<Record<string, string>>
  /** The shared pages with an error, left aside when the task started. */
  skippedPages?: readonly SkippedPage[]
  scopeStack: ReadonlyArray<{ frameId: string; scopeStageId: string | null; workerId: string }>
  /** The way into the first stage and why, where the factory leaves its start to a choice. */
  startTaken?: { to: string; reason: string }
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
  /** The person's own, on this computer for every repository. */
  personal?: true
  /** The same for copies with the same files and components; absent for a built-in. */
  contentDigest?: string
  /** `runs: background`: an agent works through it alone. */
  background?: true
  /** A built-in that is a preview: what is not proven yet, in one sentence. */
  preview?: string
  group?: FactoryGroup
  extendsRef?: string
  kind: FactorySpec["kind"]
  /** The kinds of work it takes; one alone decides what a task on it is. */
  taskTypes?: FactorySpec["taskTypes"]
  relDir: string | null
  valid: boolean
  errorCount: number
  warningCount: number
  stageCount: number
  /** Its stages in order, as a card draws them. */
  stages: ReadonlyArray<Pick<FactoryStageDef, "id" | "displayName" | "icon" | "surface">>
  /** What starts it, in a few words (core/factory-runtime/trigger-rows.ts). */
  triggerSummary: string
  /** Absent where a person or their agent starts it. */
  startedBy?: "schedule" | "event"
  gitShareState: FactoryGitVisibility["overall"]
}

/** One schedule or event of an automation, in words. */
export type TriggerRow = {
  words: string
  /** As the file writes it. */
  written: string
  /** Null for an event, which is looked for every minute, and while the automation is off. */
  nextRunAt: number | null
  /** For an event of GitHub: whose act counts. */
  who?: string
}

/** What became of asking for one round now. */
export type RunNowResult = {
  started: boolean
  /** The run under Runs. */
  run: string | null
  state: "started" | "at-work" | "nothing-open" | "held-back" | "failed"
  /** Why it did not start. */
  why?: string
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
  /** The factory's own: its schedules are written in it. */
  timezone: string
  triggers: readonly TriggerRow[]
  /** The change its schedule opened last, while that is open; `due`: a time came and waits for it. */
  waitsFor?: { task: string; pullRequest: number | null; due: boolean }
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

/** One file a draft changes: `before` is null for a new file, `after` for a removed one. */
export type FactoryDraftFile = { relPath: string; before: string | null; after: string | null }

/** The draft an agent changes when the person asks for something; the live files stay as they are. */
export type FactoryDraftState = {
  files: readonly FactoryDraftFile[]
  valid: boolean
  problems: readonly FactoryDiagnostic[]
  /** The factory as the draft draws it; absent while it has problems. */
  spec?: FactorySpec
  /** What the draft allows that the factory does not; absent while it has problems. */
  looser?: readonly import("./core/factory/allowed.ts").Loosening[]
}

export type FactoryDraftSaved =
  | { saved: true }
  /** Files the repository changed since the draft began. */
  | { moved: readonly string[] }
  | { problems: readonly FactoryDiagnostic[] }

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

/** A file or folder a check read beside the code, by its content (factory-runtime/input-digest.ts). */
export type CheckInput = { path: string; sha256: string }

export type QlCheckResult = {
  format?: typeof QL_CHECK_RESULT_FORMAT
  status: "passed" | "failed" | "unavailable" | "not-needed"
  summary: string
  durationMs: number
  tool?: { name: string; version?: string }
  checked?: number
  notChecked?: ReadonlyArray<{ path?: string; reason: string }>
  inputs?: readonly CheckInput[]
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
  /** What the suite ran with beside the code; a result counts again only for the same (stage-suite.ts). */
  inputsDigest?: string
  /** Files the check read that Git may ignore: once one changed, the result no longer stands. */
  inputs?: readonly CheckInput[]
  /** Content digests of untracked files created by the suite. */
  outputs?: Readonly<Record<string, string>>
  /** Not run because the running product did not start; asked for again once it runs. */
  waitsFor?: "environment"
  /** The agent a review was meant for, by name, where another one read in its place. */
  insteadOf?: string
}

/** A check someone switched off: it settles like one that was not needed, and its summary says it did not run. */
export const isSwitchedOff = ({
  outcome,
  summary,
}: Pick<ComponentCheckRecord, "outcome" | "summary">): boolean =>
  outcome === "not-needed" && summary === "Not run"

export type ComponentCapability = "commands" | "view" | "prompt"

/** Where a built-in stands on the Factories page. */
export type FactoryGroup = "build" | "quality" | "security" | "upkeep" | "requests"

export type ComponentDescriptor = {
  ref: ComponentRef
  origin: ComponentOrigin
  kind: CatalogKind
  name: string
  version: string
  title: string
  description?: string
  icon?: string
  /** What is not proven yet, in one sentence; set while it is a preview. */
  preview?: string
  group?: FactoryGroup
  license: string
  relDir: string | null
  digest: string
  capabilities: readonly ComponentCapability[]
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

/** Browser client for components (`ui/api-components.ts`, served by `server/component-routes.ts`). */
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
  /** The page files of a repository and of this person, there or not. */
  sharedPages(scope: ComponentScope): Promise<readonly SharedPageView[]>
  /** Writes one, or removes it with a null text, unless it changed since `expectedDigest`. */
  writeSharedPage(
    scope: ComponentScope,
    write: SharedPageWrite,
  ): Promise<{ saved: true } | { conflict: true; page: SharedPageView }>
  copyOrEjectToProject(
    ref: FactoryRef,
    targetName: string,
    mode: "copy" | "eject",
    overwrite?: boolean,
  ): Promise<{ factoryId: string; files: readonly string[]; gitVisibility: FactoryGitVisibility }>
  components: ComponentBrowserApi
  runs(ref: FactoryRef): Promise<{ runs: readonly FactoryRunRow[] }>
  automations(ref: FactoryRef): Promise<{ items: readonly LocalAutomationRuntimeState[] }>
  setAutomationEnabled(
    ref: FactoryRef,
    automationId: string,
    enabled: boolean,
    definitionDigest: string,
  ): Promise<LocalAutomationRuntimeState>
  /** One round now: the person's press is their yes, to the factory as they saw it. */
  runAutomation(
    ref: FactoryRef,
    automationId: string,
    definitionDigest: string,
  ): Promise<{ result: RunNowResult; item: LocalAutomationRuntimeState }>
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
