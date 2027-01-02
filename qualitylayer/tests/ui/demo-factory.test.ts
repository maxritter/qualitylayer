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
import { BUILTIN_BLUEPRINT_NAMES } from "../../src/core/factory/standard.ts"
import { validateFactoryFiles } from "../../src/core/factory/validator.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { componentRoute } from "../../src/server/component-routes.ts"
import { factoriesEverywhere } from "../../src/server/factory-control.ts"
import {
  DEMO_REPO_FACTORIES,
  type DemoFactoryCatalog,
  type DemoRepoCatalog,
  demoFactoryApi,
} from "../../src/ui/demo/factory-api.ts"
import catalog from "../../src/ui/demo/factory-builtins.json" with { type: "json" }
import demoDraft from "../../src/ui/demo/factory-draft.json" with { type: "json" }
import repoCatalog from "../../src/ui/demo/factory-repos.json" with { type: "json" }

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
  const entries = await factoriesEverywhere(ctx)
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
    const response = await componentRoute({ ctx }, new Request(url, init), url)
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
      ["payments", true, 3],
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
    // The demo lists what ships: every one is valid, has a group and can be finished.
    expect(live.entries.map(({ id }) => id.slice(3)).sort()).toEqual(
      [...BUILTIN_BLUEPRINT_NAMES].sort(),
    )
    for (const { id, valid, errorCount, warningCount, group } of live.entries)
      expect([id, valid, errorCount, warningCount, typeof group]).toEqual([
        id,
        true,
        0,
        0,
        "string",
      ])
    // `factory init` and every later save check a copy as the person's own, which a built-in never is.
    for (const [id, { files }] of Object.entries(live.factories)) {
      const copy = { id: "copy", builtIn: false, relDir: null, rawFiles: files }
      expect([id, (await validateFactoryFiles(copy)).diagnostics]).toEqual([id, []])
    }
  })
})
