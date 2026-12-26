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
  type FactoryBrowserApi,
  type FactoryGitVisibility,
  type FactorySpec,
  type FactoryTeammateReadiness,
  type LocalAutomationRuntimeState,
  type LocalRoleBinding,
  type SharedPageView,
  type SharedPlace,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import type { StandardDefaultsTarget } from "../api-factories.ts"
import {
  BUILTINS,
  builtinSpec,
  checkoutOf,
  DEMO_TREE_DIGEST,
  notFound,
  repoEntries,
  repoFactory,
} from "./factory-catalog.ts"
import { demoComponentsApi } from "./factory-components.ts"
import { demoFactoryDrafts } from "./factory-draft.ts"
import { DEMO_AUTOMATIONS, demoRuns } from "./factory-runs.ts"
import { demoStandardDefaultsApi } from "./factory-standard-defaults.ts"
import { PROJECTS } from "./fixtures.ts"

export {
  DEMO_REPO_FACTORIES,
  type DemoFactoryCatalog,
  type DemoRepoCatalog,
} from "./factory-catalog.ts"
export { createDemoStandardDefaults, demoStandardDefaultsApi } from "./factory-standard-defaults.ts"

const DEMO_GIT_VISIBILITY: FactoryGitVisibility = {
  overall: "committed",
  runtimeFilesStillIgnored: false,
  files: [],
}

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
