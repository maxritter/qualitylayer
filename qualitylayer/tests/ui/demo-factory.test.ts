// The demo's factories: the built-in blueprints and the repositories' own factories exactly as the App's
// server lists and loads them, and Standard's defaults saved for the demo session.
import { afterAll, describe, expect, test } from "bun:test"
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  beginFactoryDraft,
  factoryDraftDirOf,
  readFactoryDraft,
} from "../../src/core/factory/draft.ts"
import { factoryEngine, validateFactoryDraftPayload } from "../../src/core/factory/index.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { STANDARD_FACTORY_ID } from "../../src/factory-contracts.ts"
import { componentRoute } from "../../src/server/component-routes.ts"
import { builtinFactories } from "../../src/server/factory-control.ts"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import {
  createDemoStandardDefaults,
  DEMO_REPO_FACTORIES,
  type DemoFactoryCatalog,
  type DemoRepoCatalog,
  demoFactoryApi,
} from "../../src/ui/demo/factory-api.ts"
import catalog from "../../src/ui/demo/factory-builtins.json" with { type: "json" }
import demoDraft from "../../src/ui/demo/factory-draft.json" with { type: "json" }
import repoCatalog from "../../src/ui/demo/factory-repos.json" with { type: "json" }
import { demoAnswers } from "../../src/ui/demo/fetch.ts"

const FIXTURE = join(import.meta.dir, "../../src/ui/demo/factory-builtins.json")
const REPO_FIXTURE = join(import.meta.dir, "../../src/ui/demo/factory-repos.json")
const REPO_SOURCES = join(import.meta.dir, "../../src/ui/demo/factories")
const DRAFT_FIXTURE = join(import.meta.dir, "../../src/ui/demo/factory-draft.json")
const DRAFT_SOURCES = join(import.meta.dir, "../../src/ui/demo/factories-draft/acme-delivery")
const CARD = join(import.meta.dir, "../../../factory/examples/api-diff-card")
const OWN = Object.entries(DEMO_REPO_FACTORIES).flatMap(([projectId, ids]) =>
  ids.map((id) => [projectId, id] as const),
)
const homes: string[] = []
afterAll(async () => {
  for (const home of homes) await rm(home, { recursive: true, force: true })
})

/** What `GET /api/factories?scope=builtin` and `/api/factories/file` answer, from the open catalog. */
async function liveCatalog(): Promise<DemoFactoryCatalog> {
  const home = await mkdtemp(join(tmpdir(), "ql-demo-factories-"))
  homes.push(home)
  const ctx = realCtx({ cwd: home, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
  const entries = await builtinFactories(ctx)
  const factories: DemoFactoryCatalog["factories"] = {}
  for (const entry of entries) {
    const ref = { projectId: "", checkoutId: "", factoryId: entry.id }
    const { spec, treeDigest, rawFiles } = await factoryEngine.loadFactory(ctx, ref)
    factories[entry.id] = { spec, treeDigest, files: rawFiles }
  }
  return JSON.parse(JSON.stringify({ entries, factories })) as DemoFactoryCatalog
}

/** A repository holding one demo factory, and the example component its Plan uses, committed. */
async function demoRepository(factoryId: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-demo-repo-")))
  homes.push(root)
  const own = join(root, ".qualitylayer")
  await cp(join(REPO_SOURCES, factoryId), join(own, "factories", factoryId), { recursive: true })
  await cp(CARD, join(own, "components/api-diff-card"), { recursive: true })
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.name=demo", "-c", "user.email=demo@demo.test", ...args], {
      cwd: root,
    })
  git("init", "-q")
  git("add", "-A")
  expect(git("-c", "commit.gpgsign=false", "commit", "-qm", "factory").exitCode).toBe(0)
  const home = join(root, ".git/ql-home")
  const ctx = realCtx({ cwd: root, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
  return { ctx, root }
}

/** A repository's building block with its example drawn, as the App's routes answer. */
async function liveComponent(
  ctx: Ctx,
  ref: string,
): Promise<DemoRepoCatalog["components"][string]> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  await registerProject(ctx, repo.data)
  const ask = async (path: string, init?: RequestInit) => {
    const url = new URL(`http://demo.test/api/components/${path}`)
    const response = await componentRoute(
      { ctx, humanSessionId: null },
      new Request(url, init),
      url,
    )
    return (await response?.json()) as Record<string, unknown>
  }
  const projectId = repo.data.id
  const { descriptor, files, example } = await ask(
    `get?${new URLSearchParams({ projectId, checkoutId: "", ref })}`,
  )
  const { ok, previewId, diagnostics, ...view } = await ask("preview", {
    method: "POST",
    body: JSON.stringify({ projectId, ref, data: example }),
  })
  expect(ok).toBe(true)
  expect(diagnostics).toEqual([])
  return { descriptor, files, example, view } as DemoRepoCatalog["components"][string]
}

/** The repositories' own factories as the server lists and loads them from `factories/`. */
async function liveRepositories(): Promise<DemoRepoCatalog> {
  const live: DemoRepoCatalog = { entries: [], factories: {}, components: {} }
  for (const [projectId, factoryId] of OWN) {
    const { ctx, root } = await demoRepository(factoryId)
    const found = await factoryEngine.discoverFactories(ctx, root, projectId)
    live.entries.push(...found.entries.filter((entry) => !entry.builtIn))
    const ref = { projectId, checkoutId: found.checkoutId, factoryId }
    const { spec, treeDigest, rawFiles } = await factoryEngine.loadFactory(ctx, ref)
    live.factories[factoryId] = { spec, treeDigest, files: rawFiles }
    const own = Object.keys(spec.components).filter((each) => each.startsWith("local/"))
    for (const component of own) live.components[component] = await liveComponent(ctx, component)
  }
  return JSON.parse(JSON.stringify(live)) as DemoRepoCatalog
}

describe("the demo's repository factories", () => {
  test("match their files in factories/ (QL_WRITE_DEMO_FACTORIES=1 rewrites them)", async () => {
    const live = await liveRepositories()
    if (process.env.QL_WRITE_DEMO_FACTORIES === "1")
      await writeFile(REPO_FIXTURE, `${JSON.stringify(live, null, 2)}\n`)
    else expect(repoCatalog as unknown as DemoRepoCatalog).toEqual(live)
    expect(live.entries.map((e) => [e.id, e.valid, e.stageCount])).toEqual([
      ["acme-delivery", true, 6],
      ["acme-bugfix", true, 3],
      ["api-review", true, 2],
      ["pr-watcher", true, 1],
    ])
  })

  test("the draft the demo's agent makes is the engine's own reading of factories-draft/", async () => {
    const { ctx, root } = await demoRepository("acme-delivery")
    const place = { projectId: "platform", checkoutId: "demo", root }
    const folder = await beginFactoryDraft(ctx, place, "acme-delivery")
    expect(
      factoryDraftDirOf(ctx, {
        kind: "factory",
        project: "platform",
        checkout: "demo",
        factory: "acme-delivery",
        request: "x",
      }),
    ).toBe(folder)
    await cp(DRAFT_SOURCES, folder, { recursive: true })
    await rm(join(folder, "stages/simplify.md"))
    const read = await readFactoryDraft(ctx, place, "acme-delivery")
    expect(read?.problems).toEqual([])
    const live = JSON.parse(JSON.stringify(read))
    if (process.env.QL_WRITE_DEMO_FACTORIES === "1")
      await writeFile(DRAFT_FIXTURE, `${JSON.stringify(live, null, 2)}\n`)
    else expect(demoDraft as unknown).toEqual(live)
    expect(
      await readFile(
        join(root, ".qualitylayer/factories/acme-delivery/stages/simplify.md"),
        "utf8",
      ),
    ).toContain("# Simplify")
  })

  test("the YAML a visitor copies from the demo passes the App's own check", async () => {
    for (const [projectId, factoryId] of OWN) {
      const { ctx, root } = await demoRepository(factoryId)
      const ref = { projectId, checkoutId: "", factoryId }
      const { files } = await demoFactoryApi.readFile(ref, "factory.yaml")
      const copied = await Promise.all(
        files.map(async (relPath) => ({
          relPath,
          expectedDigest: null,
          content: (await demoFactoryApi.readFile(ref, relPath)).content,
        })),
      )
      const checked = await validateFactoryDraftPayload(ctx, root, {
        ref: { ...ref, factoryId: "copied" },
        baseTreeDigest: "",
        files: copied,
      })
      expect(checked.diagnostics).toEqual([])
    }
  })
})

describe("the demo's built-in blueprints", () => {
  test("match the open catalog in factory/ (QL_WRITE_DEMO_FACTORIES=1 rewrites them)", async () => {
    const live = await liveCatalog()
    if (process.env.QL_WRITE_DEMO_FACTORIES === "1")
      await writeFile(FIXTURE, `${JSON.stringify(live, null, 2)}\n`)
    else expect(catalog as unknown as DemoFactoryCatalog).toEqual(live)
    expect(live.entries.map((e) => e.id).sort()).toEqual([
      "ql/bugfix",
      "ql/ci-flake-healer",
      "ql/continuous-pr-maintainer",
      "ql/data-logic-change",
      "ql/delivery",
      "ql/docs-and-release",
      "ql/hotfix",
      "ql/migration-zero-downtime",
      "ql/performance-fix",
      "ql/pr-review-triage",
      "ql/security-hardening",
      "ql/standard",
      "ql/version-upgrade",
      "ql/watcher",
    ])
  })

  test("list by scope as the server does: builtin, all repositories, or one repository", async () => {
    const builtin = await demoFactoryApi.list("builtin")
    expect(builtin.factories).toHaveLength(14)
    expect(builtin.factories.every((f) => f.builtIn)).toBe(true)
    expect(builtin.defaultFactory).toBe(STANDARD_FACTORY_ID)

    const all = await demoFactoryApi.list("all")
    const repo = all.factories.filter((f) => !f.builtIn)
    expect(all.factories.filter((f) => f.builtIn)).toHaveLength(14)
    expect(repo.length).toBeGreaterThan(0)
    for (const entry of repo) {
      expect(entry.projectId).toBeTruthy()
      expect(entry.projectName).toBeTruthy()
      expect(entry.relDir).toStartWith(".qualitylayer/factories/")
    }

    const platform = await demoFactoryApi.list("platform")
    expect(platform.checkoutId).toBe("/demo/acme/platform")
    expect(platform.factories.filter((f) => f.builtIn)).toHaveLength(14)
    expect(platform.factories.some((f) => f.id === "acme-delivery")).toBe(true)
    await expect(demoFactoryApi.list("nowhere")).rejects.toThrow()
  })

  test("every built-in opens with its real stages and files, and no path names the old catalog", async () => {
    for (const entry of (await demoFactoryApi.list("builtin")).factories) {
      const ref = { projectId: "", checkoutId: "", factoryId: entry.id }
      const { spec, readiness } = await demoFactoryApi.get(ref)
      expect(spec.id).toBe(entry.id)
      expect(spec.blueprint.stageOrder).toHaveLength(entry.stageCount)
      expect(readiness.bindings.map((b) => b.workerId).sort()).toEqual(
        Object.keys(spec.workers).sort(),
      )
      const file = await demoFactoryApi.readFile(ref, "factory.yaml")
      expect(file.files).toContain("factory.yaml")
      expect(file.content).toContain("blueprint:")
    }
    const text = JSON.stringify(catalog) + JSON.stringify(await demoFactoryApi.list("all"))
    expect(text).not.toContain("qualitylayer/factory/")
  })
})

describe("the demo's runs", () => {
  test("stand where their tasks do, whichever moment the demo opens at", async () => {
    for (const stage of ["plan", "implement", "verify"] as const) {
      const task = await createDemoApi(() => {}, stage).api.task("platform~demo")
      const ref = { projectId: "", checkoutId: "", factoryId: STANDARD_FACTORY_ID }
      const run = (await demoFactoryApi.runs(ref)).runs.find((row) => row.taskId === task.id)
      expect(run).toMatchObject({ stage: task.stage, executingStageId: task.stage })
      expect(run?.waitingOnHuman).toBe(task.action !== null)
    }
  })
})

describe("Standard's defaults in the demo", () => {
  test("a personal change saves, shows in every repository, and a repository can override it", async () => {
    const store = createDemoStandardDefaults()
    const first = await store.read({ scope: "personal" })
    expect(first.builtin.planApproval).toBe("ask")
    expect(first.spec.parameters.planApproval?.default).toBe("ask")

    const saved = await store.write({ scope: "personal" }, { designReview: "auto" }, first.revision)
    expect(saved.personal).toEqual({ designReview: "auto" })
    expect(saved.spec.parameters.designReview?.default).toBe("auto")
    expect(saved.revision).not.toBe(first.revision)

    const repo = { scope: "project" as const, projectId: "platform" }
    const inRepo = await store.read(repo)
    expect(inRepo.spec.parameters.designReview?.default).toBe("auto")
    const overridden = await store.write(repo, { sessionMode: "fresh" }, inRepo.revision)
    expect(overridden.project).toEqual({ sessionMode: "fresh" })
    expect((await store.read({ scope: "personal" })).spec.parameters.sessionMode?.default).toBe(
      "same",
    )

    const removed = await store.write(repo, { sessionMode: null }, overridden.revision)
    expect(removed.project).toEqual({})
    const reset = await store.reset({ scope: "personal" })
    expect(reset.personal).toEqual({})
    expect(reset.spec.parameters.designReview?.default).toBe("off")
  })

  test("a stale revision or an unknown choice is refused as the server refuses it", async () => {
    const store = createDemoStandardDefaults()
    const state = await store.read({ scope: "personal" })
    await store.write({ scope: "personal" }, { secondOpinion: "auto" }, state.revision)
    await expect(
      store.write({ scope: "personal" }, { secondOpinion: "off" }, state.revision),
    ).rejects.toMatchObject({ status: 409 })
    const fresh = await store.read({ scope: "personal" })
    await expect(
      store.write({ scope: "personal" }, { secondOpinion: "loud" }, fresh.revision),
    ).rejects.toMatchObject({ status: 400 })
  })

  test("the page's own requests reach the same in-memory defaults: GET, PUT and DELETE", async () => {
    const answer = demoAnswers("", undefined, { base: "http://demo.test/app-demo/" })
    const call = async (path: string, init?: RequestInit) => {
      const response = await answer(`http://demo.test${path}`, init)
      if (!response) throw new Error(`${path} was not answered`)
      return { status: response.status, body: await response.json() }
    }
    const read = await call("/api/factories/standard-overlay?scope=personal")
    expect(read.status).toBe(200)
    const put = await call("/api/factories/standard-overlay", {
      method: "PUT",
      body: JSON.stringify({
        scope: "personal",
        parameters: { sonar: false },
        expectedRevision: read.body.revision,
      }),
    })
    expect(put.body.personal).toEqual({ sonar: false })
    const stale = await call("/api/factories/standard-overlay", {
      method: "PUT",
      body: JSON.stringify({ scope: "personal", parameters: {}, expectedRevision: "old" }),
    })
    expect(stale.status).toBe(409)
    const deleted = await call("/api/factories/standard-overlay", {
      method: "DELETE",
      body: JSON.stringify({ scope: "personal" }),
    })
    expect(deleted.body.personal).toEqual({})

    const builtin = await call("/api/factories?scope=builtin")
    expect(builtin.body.factories).toHaveLength(14)
    const standard = await call(`/api/factories/get?factoryId=${STANDARD_FACTORY_ID}`)
    expect(standard.body.spec.blueprint.stageOrder).toEqual(["plan", "implement", "verify"])
  })
})
