// Zero-network in-browser FactoryBrowserApi for /app-demo/ and the website interactive demo.
// Never invokes fetch() or touches any local files or servers.
//
// The built-in blueprints come from `factory-builtins.json`, written from the open catalog in
// `factory/` by the real engine (`QL_WRITE_DEMO_FACTORIES=1 bun run test tests/ui/demo-factory.test.ts`),
// so the demo lists and opens them exactly as `GET /api/factories?scope=builtin` does. The
// repositories' own factories are the real files in `factories/`, loaded by the same engine into
// `factory-repos.json` by the same command. Standard's defaults are kept in memory for the session.

import { PAGE_SURFACES, sharedPageFile } from "../../core/factory/page-files.ts"
import type { PageSurface } from "../../core/factory/page-outline.ts"
import {
  type AutomationRun,
  type ComponentBrowserApi,
  type ComponentDescriptor,
  type ComponentSectionView,
  type FactoryBrowserApi,
  type FactoryDiscoveryEntry,
  type FactoryGitVisibility,
  type FactorySpec,
  type FactoryTeammateReadiness,
  type LocalAutomationRuntimeState,
  type LocalRoleBinding,
  type ResolvedFactoryRun,
  type SharedPageView,
  type SharedPlace,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import type {
  StandardDefaultsApi,
  StandardDefaultsState,
  StandardDefaultsTarget,
} from "../api-factories.ts"
import { ApiError } from "../http.ts"
import builtinCatalog from "./factory-builtins.json" with { type: "json" }
import { demoFactoryDrafts } from "./factory-draft.ts"
import repoCatalog from "./factory-repos.json" with { type: "json" }
import { PROJECTS } from "./fixtures.ts"
import { DEMO_TASK_ID, REPORT_RUN } from "./identity.ts"
import { taskInRuns } from "./run-tasks.ts"

/** Factories as the App's server lists and loads them. */
export type DemoFactoryCatalog = {
  entries: FactoryDiscoveryEntry[]
  factories: Record<
    string,
    {
      spec: FactorySpec
      treeDigest: string
      files: Record<string, { content: string; sha256: string }>
    }
  >
}

const BUILTINS = builtinCatalog as unknown as DemoFactoryCatalog
const DEMO_TREE_DIGEST = "sha256:demo000000000000000000000000000000000000000000000000000000000001"
const DEMO_GIT_VISIBILITY: FactoryGitVisibility = {
  overall: "committed",
  runtimeFilesStillIgnored: false,
  files: [],
}

/** The folders in `factories/` each demo repository holds; the other repositories have none. */
export const DEMO_REPO_FACTORIES: Readonly<Record<string, readonly string[]>> = {
  platform: ["acme-delivery", "acme-bugfix", "api-review"],
  pay: ["pr-watcher"],
}

/** The repository factories, with the building blocks their pages name and each one's example. */
export type DemoRepoCatalog = DemoFactoryCatalog & {
  components: Record<
    string,
    {
      descriptor: ComponentDescriptor
      files: readonly string[]
      example: unknown
      view: ComponentSectionView
    }
  >
}

const REPOS = repoCatalog as unknown as DemoRepoCatalog

const checkoutOf = (projectId: string) => PROJECTS.find((p) => p.id === projectId)?.paths[0] ?? ""

function repoEntries(projectId?: string): FactoryDiscoveryEntry[] {
  return Object.entries(DEMO_REPO_FACTORIES).flatMap(([project, ids]) =>
    projectId && project !== projectId
      ? []
      : REPOS.entries
          .filter((entry) => ids.includes(entry.id))
          .map((entry) => ({
            ...entry,
            projectId: project,
            projectName: PROJECTS.find((p) => p.id === project)?.name ?? project,
            checkoutId: checkoutOf(project),
          })),
  )
}

const repoFactory = (projectId: string, factoryId: string) =>
  repoEntries(projectId).some((entry) => entry.id === factoryId)
    ? REPOS.factories[factoryId]
    : undefined

function notFound(what: string): never {
  throw new ApiError(`${what} not found.`, 404, "not_found")
}

// ---------------------------------------------------------------------------------------------
// Standard's defaults: personal and per repository, kept in memory for this demo session.

type ParamValue = string | boolean | number
type Values = Record<string, ParamValue>

function builtinSpec(factoryId: string): FactorySpec | null {
  return BUILTINS.factories[factoryId]?.spec ?? null
}

function standardSpec(): FactorySpec {
  return builtinSpec(STANDARD_FACTORY_ID) ?? notFound("Standard")
}

/** Standard with the given values as its parameter defaults: what new tasks start with. */
function withDefaults(spec: FactorySpec, values: Values): FactorySpec {
  const parameters = Object.fromEntries(
    Object.entries(spec.parameters).map(([id, def]) => [
      id,
      values[id] === undefined ? def : { ...def, default: values[id] },
    ]),
  ) as FactorySpec["parameters"]
  return { ...spec, parameters }
}

/** The server's check: a known parameter, a value of its type, an enum choice it offers. */
function validate(spec: FactorySpec, patch: Record<string, ParamValue | null>) {
  for (const [id, value] of Object.entries(patch)) {
    const def = spec.parameters[id]
    if (!def) throw new ApiError(`Standard has no parameter "${id}".`, 400, "bad_args")
    if (value === null) continue
    const ok =
      def.type === "enum"
        ? def.choices.some((choice) => choice.value === value)
        : def.type === "boolean"
          ? typeof value === "boolean"
          : def.type === "number"
            ? typeof value === "number"
            : typeof value === "string"
    if (!ok)
      throw new ApiError(
        `"${String(value)}" is not a choice for ${def.label ?? id}.`,
        400,
        "bad_args",
      )
  }
}

export function createDemoStandardDefaults(): StandardDefaultsApi {
  let personal: Values = {}
  const projects = new Map<string, Values>()
  const revisions = new Map<string, number>()
  const key = (target: StandardDefaultsTarget) =>
    target.scope === "project" ? `project:${target.projectId ?? ""}` : "personal"
  const revisionOf = (scope: string) => `demo-${scope}-${revisions.get(scope) ?? 0}`
  const bump = (scope: string) => revisions.set(scope, (revisions.get(scope) ?? 0) + 1)

  const read = (target: StandardDefaultsTarget): StandardDefaultsState => {
    const spec = standardSpec()
    const builtin = Object.fromEntries(
      Object.entries(spec.parameters).map(([id, def]) => [id, def.default]),
    ) as Values
    const project = target.scope === "project" ? (projects.get(target.projectId ?? "") ?? {}) : {}
    const scoped = target.scope === "project" && Object.keys(project).length > 0
    const personalRevision = revisionOf("personal")
    const projectRevision = revisionOf(key(target))
    return {
      scope: target.scope,
      parameters: target.scope === "project" ? { ...project } : { ...personal },
      personal: { ...personal },
      project: { ...project },
      builtin,
      spec: withDefaults(spec, { ...builtin, ...personal, ...project }),
      revision: scoped ? projectRevision : personalRevision,
      overlayRevision: `${personalRevision}|${projectRevision}`,
    }
  }

  const check = (target: StandardDefaultsTarget, expected: string | undefined) => {
    if (!expected) return
    const now = read(target)
    const known = [now.revision, now.overlayRevision, revisionOf(key(target))]
    if (!known.includes(expected))
      throw new ApiError("Reload Standard defaults before saving.", 409, "conflict")
  }

  return {
    read: async (target) => read(target),
    write: async (target, patch, expectedRevision) => {
      check(target, expectedRevision)
      validate(standardSpec(), patch)
      const scope = key(target)
      const next: Values = {
        ...(target.scope === "project" ? (projects.get(target.projectId ?? "") ?? {}) : personal),
      }
      for (const [id, value] of Object.entries(patch)) {
        if (value === null) delete next[id]
        else next[id] = value
      }
      if (target.scope === "project") projects.set(target.projectId ?? "", next)
      else personal = next
      bump(scope)
      return read(target)
    },
    reset: async (target, expectedRevision) => {
      check(target, expectedRevision)
      if (target.scope === "project") projects.delete(target.projectId ?? "")
      else personal = {}
      bump(key(target))
      return read(target)
    },
  }
}

/** The demo session's Standard defaults: the Studio's Config and the page's own requests share them. */
export const demoStandardDefaultsApi: StandardDefaultsApi = createDemoStandardDefaults()

// ---------------------------------------------------------------------------------------------

const AGENTS = {
  claude: {
    resolvedAgent: "claude-code",
    resolvedModel: "opus",
    modelFamily: "anthropic",
  },
  codex: { resolvedAgent: "codex", resolvedModel: "gpt-6.3-astra", modelFamily: "openai" },
} as const

/** Every worker bound to an agent on this demo computer; reviews and second opinions use Codex. */
function readinessFor(spec: FactorySpec, projectId: string): FactoryTeammateReadiness {
  const bindings = Object.entries(spec.workers).map(([workerId, worker]) => {
    const other = /review|opinion|audit/.test(workerId)
    return {
      workerId,
      workerRole:
        (worker as { workerRole?: string }).workerRole ?? (other ? "review" : "implement"),
      ...(other ? AGENTS.codex : AGENTS.claude),
      resolvedEffort: "high",
      permissionCeiling: other ? "fewer" : "own",
      requiresPerRunBypassConfirm: false,
      status: "ready",
      source: "settings",
    } as unknown as LocalRoleBinding
  })
  return {
    ref: { projectId, checkoutId: checkoutOf(projectId), factoryId: spec.id },
    validDefinition: true,
    readyOnThisMachine: true,
    unsupportedCapabilities: [],
    bindings,
    requiredTools: [],
    unconsentedItems: [],
    gitVisibility: DEMO_GIT_VISIBILITY,
  }
}

const DEMO_COMPONENTS: readonly ComponentDescriptor[] = [
  {
    ref: "ql/check/qlty",
    origin: "builtin",
    kind: "check",
    name: "qlty",
    version: "1.0.0",
    title: "Qlty maintainability",
    description: "0-token complexity and smell check on changed files.",
    license: "Apache-2.0",
    relDir: "checks/qlty",
    digest: "sha256:qlty",
    capabilities: ["commands"],
    trust: "builtin",
    params: {},
    usedBy: ["acme-delivery"],
    gitShareState: "committed",
    valid: true,
    diagnostics: [],
  },
]

const demoComponentsApi: ComponentBrowserApi = {
  list: async () => ({
    components: [
      ...DEMO_COMPONENTS,
      ...Object.values(REPOS.components).map(({ descriptor }) => descriptor),
    ],
    catalogDigest: DEMO_TREE_DIGEST,
  }),
  get: async (_scope, ref) =>
    REPOS.components[ref] ?? {
      descriptor: DEMO_COMPONENTS[0] as ComponentDescriptor,
      files: ["component.yaml"],
      example: { status: "passed", summary: "0 issues", findings: [] },
    },
  validateDraft: async () => ({ valid: true, diagnostics: [] }),
  componentView: async () => ({ html: "", client: "", viewDigest: DEMO_TREE_DIGEST }),
  preview: async (_scope, ref) => ({
    ...(REPOS.components[ref]?.view ?? {
      component: ref,
      componentDigest: DEMO_TREE_DIGEST,
      title: "Qlty maintainability",
      render: { tier: 1, tree: [] },
      data: { status: "passed", summary: "0 issues" },
      fallbackMarkdown: "Qlty maintainability: 0 issues",
      readOnly: true,
    }),
    diagnostics: [],
  }),
  grants: async () => ({ epoch: 0, grants: [] }),
  prepareConsent: async () => ({
    challenge: "demo",
    digest: DEMO_TREE_DIGEST,
    summary: "Demo preview only",
    expiresAt: Date.now() + 60_000,
  }),
  confirmConsent: async () => {
    throw new Error("Consent grants are disabled in the interactive demo.")
  },
  revokeGrant: async () => ({ epoch: 0 }),
}

/** A factory's spec: a built-in (Standard with the session's defaults) or a repository's own. */
async function specFor(projectId: string, factoryId: string): Promise<FactorySpec> {
  if (factoryId === STANDARD_FACTORY_ID)
    return (
      await demoStandardDefaultsApi.read(
        projectId ? { scope: "project", projectId } : { scope: "personal" },
      )
    ).spec
  const builtin = builtinSpec(factoryId)
  if (builtin) return builtin
  const saved = demoFactoryDrafts.saved(factoryId)?.spec
  if (saved) return saved
  const own = repoFactory(projectId, factoryId)
  return own ? own.spec : notFound(`Factory "${factoryId}"`)
}

function readFactoryFile(projectId: string, factoryId: string, relPath: string) {
  const saved = demoFactoryDrafts.saved(factoryId)?.files.find((file) => file.relPath === relPath)
  const factory =
    BUILTINS.factories[factoryId] ??
    repoFactory(projectId, factoryId) ??
    notFound(`Factory "${factoryId}"`)
  const file = factory.files[relPath] ?? notFound(`File "${relPath}"`)
  const files = Object.keys(factory.files).sort((a, b) => a.localeCompare(b))
  return { content: saved?.after ?? file.content, digest: file.sha256, files }
}

const defaultsTarget = (input: {
  scope?: "personal" | "project"
  projectId?: string
}): StandardDefaultsTarget =>
  input.scope === "project" || (input.scope === undefined && input.projectId)
    ? { scope: "project", projectId: input.projectId ?? "" }
    : { scope: "personal" }

const NOW = Date.now()

function runStatus(task: TaskDetail): ResolvedFactoryRun["status"] {
  if (task.stage === "shipped") return "completed"
  if (task.stage === "abandoned") return "cancelled"
  return task.action === null ? "running" : "waiting-human"
}

/** One of the demo's tasks as its Standard run; none once the task is deleted. */
function demoRun(
  runId: string,
  taskId: string,
  ago: { started: number; updated: number },
): ResolvedFactoryRun[] {
  const task = taskInRuns(taskId)
  if (!task) return []
  const status = runStatus(task)
  const over = status === "completed" || status === "cancelled"
  const stage = over ? "verify" : task.stage
  return [
    {
      runId,
      projectId: task.project,
      projectName: task.projectName,
      factoryId: STANDARD_FACTORY_ID,
      factoryName: "Standard",
      status,
      waitingOnHuman: status === "waiting-human",
      taskId,
      taskSlug: taskId.split("~").pop() ?? taskId,
      title: task.title,
      stage,
      checkoutId: checkoutOf(task.project),
      revision: 6,
      executingStageId: over ? null : stage,
      executingAttemptId: over ? null : `att-${stage}`,
      createdAt: NOW - ago.started * 60_000,
      updatedAt: NOW - ago.updated * 60_000,
      trigger: { kind: "manual", by: "app" },
      attempts: [],
      bindings: {},
      pinnedSpec: standardSpec(),
    } as unknown as ResolvedFactoryRun,
  ]
}

/** Finished tasks on acme's own delivery factory: [title, days ago, minutes and thousand tokens per stage]. */
const DELIVERED: readonly (readonly [string, number, readonly (readonly [number, number])[]])[] = [
  [
    "Export invoices as CSV",
    2,
    [
      [9, 410],
      [31, 2_900],
      [5, 380],
      [4, 0],
      [11, 920],
      [8, 540],
    ],
  ],
  [
    "Search customers by VAT ID",
    4,
    [
      [7, 350],
      [22, 2_100],
      [4, 290],
      [3, 0],
      [9, 780],
      [6, 430],
    ],
  ],
  [
    "Seat limit in the admin API",
    8,
    [
      [12, 520],
      [44, 3_800],
      [6, 450],
      [5, 0],
      [14, 1_150],
      [9, 610],
    ],
  ],
]

function deliveredRun(
  [title, days, stages]: (typeof DELIVERED)[number],
  index: number,
): ResolvedFactoryRun {
  const spec = repoFactory("platform", "acme-delivery")?.spec ?? notFound("acme-delivery")
  const endedAt = NOW - days * 86_400_000
  return {
    runId: `demo-run-delivered-${index}`,
    projectId: "platform",
    projectName: PROJECTS.find((p) => p.id === "platform")?.name ?? "platform",
    factoryId: spec.id,
    factoryName: spec.name,
    status: "completed",
    taskId: null,
    title,
    stage: "end",
    checkoutId: checkoutOf("platform"),
    executingStageId: null,
    executingAttemptId: null,
    createdAt: endedAt - 3 * 3_600_000,
    updatedAt: endedAt,
    trigger: { kind: "manual", by: "app" },
    returnBudgetsUsed: index === 2 ? { implement: 1 } : {},
    attempts: spec.blueprint.stageOrder.map((stageId, at) => ({
      stageId,
      durationMs: (stages[at]?.[0] ?? 0) * 60_000,
      resolvedAgent: stageId === "checks" ? null : stageId === "reviews" ? "codex" : "claude-code",
      telemetry: { checkOutcomes: {} },
    })),
    stageUsage: Object.fromEntries(
      spec.blueprint.stageOrder.map((stageId, at) => [
        stageId,
        { ms: (stages[at]?.[0] ?? 0) * 60_000, tokens: (stages[at]?.[1] ?? 0) * 1_000 },
      ]),
    ),
  } as unknown as ResolvedFactoryRun
}

/** The hourly watcher's last report. */
const REPORTS: readonly AutomationRun[] = [
  {
    projectId: "pay",
    checkoutId: checkoutOf("pay"),
    factoryId: "pr-watcher",
    dispatchMode: "run-log",
    runId: REPORT_RUN,
    automationId: "open-pull-requests",
    createdAt: NOW - 14 * 60_000,
    updatedAt: NOW - 12 * 60_000,
    status: "completed",
    title:
      "One of your three pull requests needs you: Anna asked a question on the webhook retries.",
    hasPage: true,
    prs: [
      report(417, "passed", "REVIEW_REQUIRED", ["comments"]),
      report(419, "pending", "REVIEW_REQUIRED", ["opened"]),
      report(414, "passed", "REVIEW_REQUIRED", []),
    ],
    escalations: [],
    denied: [],
  },
]

function report(number: number, build: string, approval: string, changes: readonly string[]) {
  return {
    repository: "acme/payments",
    number,
    headSha: `demo${number}`,
    build,
    approval,
    changes,
    own: true,
  }
}

const reportRun = (automationRun: AutomationRun): ResolvedFactoryRun =>
  ({
    runId: automationRun.runId,
    projectId: "pay",
    projectName: PROJECTS.find((p) => p.id === "pay")?.name ?? "pay",
    factoryId: "pr-watcher",
    factoryName: "pr-watcher",
    status: automationRun.status,
    taskSlug: null,
    title: automationRun.title,
    checkoutId: automationRun.checkoutId,
    executingStageId: null,
    executingAttemptId: null,
    createdAt: automationRun.createdAt,
    updatedAt: automationRun.updatedAt,
    trigger: {
      kind: "automation",
      automationId: automationRun.automationId,
      eventKey: "hourly",
      coalescedCount: 0,
    },
    returnBudgetsUsed: {},
    attempts: [],
    automationRun,
  }) as unknown as ResolvedFactoryRun

const demoRuns = (): readonly ResolvedFactoryRun[] => [
  ...REPORTS.map(reportRun),
  ...DELIVERED.map((run, index) => deliveredRun(run, index)),
  ...demoRun("demo-run-billing", DEMO_TASK_ID, { started: 36, updated: 2 }),
  ...demoRun("demo-run-webhook", "webhook", { started: 22, updated: 1 }),
]

const DEMO_AUTOMATIONS: readonly LocalAutomationRuntimeState[] = [
  {
    ref: { projectId: "pay", checkoutId: checkoutOf("pay"), factoryId: "pr-watcher" },
    automationId: "open-pull-requests",
    enabledLocally: true,
    consentedDefinitionDigest: "demo",
    consentStale: false,
    hostRunning: true,
    nextRunAt: NOW + 46 * 60_000,
    timezone: "UTC",
    lastTickAt: NOW - 14 * 60_000,
    lastOutcome: "dispatched",
    latestRun: REPORTS[0],
    noOpCountSinceLastDispatch: 0,
    missedTicksCoalesced: 0,
    expiredSlotsSkipped: 0,
  },
]

/** The pages written in this demo session, by repository or person, and stage. */
const sharedTexts = new Map<string, string | null>()
const pageKey = (projectId: string, place: SharedPlace, surface: PageSurface) =>
  `${place === "repository" ? projectId : ""}:${place}:${surface}`

const demoPages = (projectId: string): SharedPageView[] =>
  PAGE_SURFACES.flatMap((surface) =>
    (["repository", "person"] as const)
      .filter((place) => place === "person" || projectId !== "")
      .map((place) => {
        const text = sharedTexts.get(pageKey(projectId, place, surface)) ?? null
        const file = sharedPageFile(place, surface)
        return { surface, place, file, text, digest: text }
      }),
  )

export const demoFactoryApi: FactoryBrowserApi = {
  // As the server: `builtin`, `all` (built-ins and every repository's own) or one repository.
  list: async (projectId) => {
    const builtins = BUILTINS.entries.map((entry) => ({ ...entry }))
    if (projectId === "builtin" || projectId === "all" || projectId === "")
      return {
        checkoutId: "",
        factories: projectId === "builtin" ? builtins : [...builtins, ...repoEntries()],
        defaultFactory: STANDARD_FACTORY_ID,
      }
    if (!PROJECTS.some((p) => p.id === projectId)) notFound("Project or checkout")
    return {
      checkoutId: checkoutOf(projectId),
      factories: [...builtins, ...repoEntries(projectId)],
      defaultFactory: STANDARD_FACTORY_ID,
    }
  },
  get: async (ref) => {
    const spec = await specFor(ref.projectId, ref.factoryId)
    return {
      spec,
      readiness: readinessFor(spec, ref.projectId),
      treeDigest:
        (BUILTINS.factories[ref.factoryId] ?? repoFactory(ref.projectId, ref.factoryId))
          ?.treeDigest ?? DEMO_TREE_DIGEST,
    }
  },
  validateDraft: async (draft) => ({
    valid: true,
    diagnostics: [],
    spec: await specFor(draft.ref.projectId, draft.ref.factoryId),
  }),
  readiness: async (ref) =>
    readinessFor(await specFor(ref.projectId, ref.factoryId), ref.projectId),
  readFile: async (ref, relPath) => readFactoryFile(ref.projectId, ref.factoryId, relPath),
  commitDraft: async (draft) => ({
    saved: true,
    treeDigest: DEMO_TREE_DIGEST,
    spec: await specFor(draft.ref.projectId, draft.ref.factoryId),
    gitVisibility: DEMO_GIT_VISIBILITY,
  }),
  applyGitignorePatch: async () => ({ applied: true, gitVisibility: DEMO_GIT_VISIBILITY }),
  saveStandardOverlay: async (input) => {
    const saved = await demoStandardDefaultsApi.write(
      defaultsTarget(input),
      input.parameters,
      input.expectedRevision,
    )
    return { saved: true, revision: saved.revision, spec: saved.spec }
  },
  resetStandardOverlay: async (input) => {
    const reset = await demoStandardDefaultsApi.reset(
      defaultsTarget(input ?? {}),
      input?.expectedRevision,
    )
    return { revision: reset.revision, spec: reset.spec }
  },
  sharedPages: async ({ projectId }) => demoPages(projectId),
  writeSharedPage: async ({ projectId }, { surface, place, text }) => {
    sharedTexts.set(pageKey(projectId, place, surface), text)
    return { saved: true }
  },
  copyOrEjectToProject: async (_ref, targetName) => ({
    factoryId: targetName,
    files: ["factory.yaml"],
    gitVisibility: DEMO_GIT_VISIBILITY,
  }),
  components: demoComponentsApi,
  runs: async (ref) => {
    const runs = demoRuns().filter(
      (run) =>
        (!ref.factoryId || run.factoryId === ref.factoryId) &&
        (!ref.projectId || run.projectId === ref.projectId),
    )
    return { runs }
  },
  automations: async (ref) => ({
    items: DEMO_AUTOMATIONS.filter((item) => item.ref.factoryId === ref.factoryId),
  }),
  setAutomationEnabled: async (_ref, automationId, enabled, definitionDigest) =>
    ({
      ...DEMO_AUTOMATIONS[0],
      automationId,
      enabledLocally: enabled,
      definitionDigest,
    }) as LocalAutomationRuntimeState,
  testTrigger: async () => ({
    matched: true,
    targetStage: "triage",
    path: ["triage"],
    wouldDispatch: true,
    summary: "Matched schedule/cron_fired -> triage (triage).",
  }),
  migrationStatus: async () =>
    ({
      status: "up-to-date",
      bannerDismissed: true,
      legacyVersion: 15,
      currentVersion: 17,
    }) as unknown as Awaited<ReturnType<FactoryBrowserApi["migrationStatus"]>>,
  dismissMigrationBanner: async () => ({ dismissed: true }),
  retryMigration: async () =>
    ({
      status: "up-to-date",
      bannerDismissed: true,
      legacyVersion: 15,
      currentVersion: 17,
    }) as unknown as Awaited<ReturnType<FactoryBrowserApi["retryMigration"]>>,
}
