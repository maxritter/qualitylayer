// A factory changed by asking: the draft lies beside the repository, never in it, until it is saved.
import { afterAll, beforeEach, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readFactoryRequest } from "../../src/core/factory/draft-prompt.ts"
import { checkoutIdOf } from "../../src/core/factory-runtime/paths.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { FactoryPurpose } from "../../src/core/run/contracts.ts"
import { launchSpec } from "../../src/core/run/launch-spec.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import type { FactoryDraftSaved, FactoryDraftState } from "../../src/factory-contracts.ts"
import { sha256 } from "../../src/server/factory-helpers.ts"
import { factoryRoute } from "../../src/server/factory-routes.ts"
import { requestNeedsLicence } from "../../src/server/licence-gate.ts"
import { purposeContext } from "../../src/server/run-purpose-context.ts"
import { parseRunStart } from "../../src/server/runs.ts"
import { classify } from "../../src/server/watch.ts"
import { plainProblems } from "../../src/ui/factory/draft-problems.ts"

const DEMO = join(import.meta.dir, "../../src/ui/demo/factories")
const made: string[] = []
afterAll(async () => {
  for (const dir of made) await rm(dir, { recursive: true, force: true })
})

let ctx: Ctx
let root: string
let live: string
let purpose: FactoryPurpose
let ref: { projectId: string; checkoutId: string; factoryId: string }

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "ql-ask-")))
  made.push(root)
  live = join(root, ".qualitylayer/factories/acme-bugfix")
  await cp(join(DEMO, "acme-bugfix"), live, { recursive: true })
  Bun.spawnSync(["git", "init", "-q"], { cwd: root })
  const home = join(root, ".git/ql-home")
  await mkdir(home, { recursive: true })
  ctx = realCtx({ cwd: root, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  await registerProject(ctx, repo.data)
  ref = { projectId: repo.data.id, checkoutId: checkoutIdOf(root), factoryId: "acme-bugfix" }
  purpose = {
    kind: "factory",
    project: ref.projectId,
    checkout: ref.checkoutId,
    factory: ref.factoryId,
    stage: "fix",
    request: "Fix at most twice",
  }
})

async function api<T>(method: "GET" | "POST", action: string, body?: object, mayChange = true) {
  const url = new URL(`http://x/api/factories/draft${action}`)
  if (method === "GET")
    for (const [key, value] of Object.entries(ref)) url.searchParams.set(key, value)
  const request = new Request(url, {
    method,
    ...(method === "POST" ? { body: JSON.stringify({ ref, ...body }) } : {}),
  })
  const response = await factoryRoute({ ctx, mayChange, humanSessionId: null }, request, url)
  return { status: response?.status, ...((await response?.json()) as T) }
}
const read = async () =>
  (await api<{ draft: FactoryDraftState | null }>("GET", "")).draft as FactoryDraftState
const save = async (over = false) =>
  (await api<{ result: FactoryDraftSaved }>("POST", "/save", { over })).result

/** The agent's start, as `startAgentRun` resolves it before anything is launched. */
const start = () =>
  purposeContext(
    ctx,
    parseRunStart({ agent: "claude-code", purpose, idempotencyKey: crypto.randomUUID() }),
  )

test("a start works in the repository on a draft outside it, and the agent is told so", async () => {
  const { cwd, factoryDraftDir = "" } = await start()
  expect(cwd).toBe(root)
  expect(factoryDraftDir.startsWith(ctx.home)).toBe(true)
  expect(classify(join(factoryDraftDir, "factory.yaml"))).toBe("factory-draft-changed")
  const spec = launchSpec({ agent: "codex", purpose, factoryDraftDir, perm: "bypass" })
  expect(spec.args).toContain(factoryDraftDir)
  for (const words of [factoryDraftDir, 'stage "fix"', "Fix at most twice"])
    expect(spec.prompt).toContain(words)
  // The conversation shows what the person asked, not what QualityLayer told the agent beside it.
  expect(readFactoryRequest(spec.prompt ?? "")?.request).toBe("Fix at most twice")
})

test("an edit shows as a draft with its files, and Save writes it into the repository", async () => {
  const { factoryDraftDir = "" } = await start()
  await writeFile(join(factoryDraftDir, "stages/fix.md"), "# Fix\n\nTwo tries.\n")
  await rename(join(factoryDraftDir, "stages/verify.md"), join(factoryDraftDir, "stages/proof.md"))
  await writeFile(
    join(factoryDraftDir, "factory.yaml"),
    (await readFile(join(live, "factory.yaml"), "utf8")).replace(
      "stages/verify.md",
      "stages/proof.md",
    ),
  )
  const draft = await read()
  expect(draft.problems).toEqual([])
  expect(draft.spec?.blueprint.stageOrder).toEqual(["reproduce", "fix", "verify"])
  expect(draft.files.map((file) => [file.relPath, file.after === null])).toEqual([
    ["factory.yaml", false],
    ["stages/fix.md", false],
    ["stages/proof.md", false],
    ["stages/verify.md", true],
  ])
  expect(await readFile(join(live, "stages/fix.md"), "utf8")).not.toContain("Two tries")

  expect(await save()).toEqual({ saved: true })
  expect(await readFile(join(live, "stages/fix.md"), "utf8")).toContain("Two tries")
  expect(existsSync(join(live, "stages/proof.md"))).toBe(true)
  expect(existsSync(join(live, "stages/verify.md"))).toBe(false)
  // Nothing is left to save and no session holds the draft, so it is gone.
  expect(await read()).toBeNull()
  expect(existsSync(factoryDraftDir)).toBe(false)
})

test("reading a draft an agent is about to work on leaves its folder there", async () => {
  const { factoryDraftDir = "" } = await start()
  expect(await read()).toBeNull()
  expect(existsSync(join(factoryDraftDir, "factory.yaml"))).toBe(true)
})

test("a draft without changes follows the repository; what a discarded agent left is not in it", async () => {
  const { factoryDraftDir = "" } = await start()
  await writeFile(join(live, "stages/fix.md"), "# Fix\n\nFrom a pull.\n")
  await start()
  expect(await readFile(join(factoryDraftDir, "stages/fix.md"), "utf8")).toContain("From a pull")

  await api("POST", "/discard")
  await mkdir(join(factoryDraftDir, "stages"), { recursive: true })
  await writeFile(join(factoryDraftDir, "stages/late.md"), "# Late\n")
  await start()
  expect(existsSync(join(factoryDraftDir, "stages/late.md"))).toBe(false)
})

test("Save checks the draft against the files still in the repository", async () => {
  const prompt = join(live, "stages/proof.md")
  await writeFile(prompt, "# Proof\n")
  const { factoryDraftDir = "" } = await start()
  const yaml = await readFile(join(live, "factory.yaml"), "utf8")
  await writeFile(
    join(factoryDraftDir, "factory.yaml"),
    yaml.replace("stages/verify.md", "stages/proof.md"),
  )
  await rename(prompt, join(live, "stages/archive.md"))
  expect((await read()).valid).toBe(true)
  expect(await save()).toHaveProperty("problems")
  expect(await readFile(join(live, "factory.yaml"), "utf8")).toBe(yaml)
})

test("a draft with problems is not saved and says what is wrong", async () => {
  const { factoryDraftDir = "" } = await start()
  const yaml = await readFile(join(live, "factory.yaml"), "utf8")
  await writeFile(join(factoryDraftDir, "factory.yaml"), yaml.replace("to: verify", "to: nowhere"))
  const draft = await read()
  expect(draft.valid).toBe(false)
  expect(draft.spec).toBeUndefined()
  expect(draft.problems.map((problem) => problem.message).join()).toContain("nowhere")
  expect(await save()).toHaveProperty("problems")
  expect(await readFile(join(live, "factory.yaml"), "utf8")).toBe(yaml)

  // The schema check says this one six times; the person reads it once.
  await writeFile(
    join(factoryDraftDir, "factory.yaml"),
    yaml.replace("      prompt: { file: stages/verify.md }\n", ""),
  )
  const [problem, ...more] = plainProblems((await read()).problems)
  expect(problem?.words).toBe("Verify: “prompt” is missing")
  expect(problem?.at).toMatch(/^factory\.yaml:\d+$/)
  expect(more).toEqual([])
})

test("a file the repository changed meanwhile stops the save until the person says so", async () => {
  const { factoryDraftDir = "" } = await start()
  await writeFile(join(factoryDraftDir, "stages/fix.md"), "# Fix\n\nFrom the draft.\n")
  await writeFile(join(live, "stages/fix.md"), "# Fix\n\nFrom a pull.\n")
  expect(await save()).toEqual({ moved: ["stages/fix.md"] })
  expect(await readFile(join(live, "stages/fix.md"), "utf8")).toContain("From a pull")
  expect(await save(true)).toEqual({ saved: true })
  expect(await readFile(join(live, "stages/fix.md"), "utf8")).toContain("From the draft")
})

test("once its agent merges what the repository changed, the draft saves", async () => {
  const { factoryDraftDir = "" } = await start()
  await writeFile(join(factoryDraftDir, "stages/fix.md"), "# Fix\n\nFrom the draft.\n")
  await writeFile(join(live, "stages/fix.md"), "# Fix\n\nFrom a pull.\n")
  await writeFile(join(live, "stages/verify.md"), "# Verify\n\nFrom a pull.\n")
  expect(await save()).toEqual({ moved: ["stages/fix.md"] })
  await api("POST", "/merge")
  // The change it shows is now one to the pulled file, and the file it leaves alone came along.
  expect((await read()).files).toEqual([
    {
      relPath: "stages/fix.md",
      before: "# Fix\n\nFrom a pull.\n",
      after: "# Fix\n\nFrom the draft.\n",
    },
  ])
  await writeFile(join(factoryDraftDir, "stages/fix.md"), "# Fix\n\nFrom both.\n")
  expect(await save()).toEqual({ saved: true })
  expect(await readFile(join(live, "stages/fix.md"), "utf8")).toContain("From both")
  expect(await readFile(join(live, "stages/verify.md"), "utf8")).toContain("From a pull")
})

test("Discard leaves the repository untouched and removes the draft", async () => {
  const before = Bun.spawnSync(["git", "status", "--porcelain", "-uall"], { cwd: root }).stdout
  const { factoryDraftDir = "" } = await start()
  await writeFile(join(factoryDraftDir, "stages/new.md"), "# New\n")
  await api("POST", "/discard")
  expect(existsSync(join(factoryDraftDir, ".."))).toBe(false)
  expect(Bun.spawnSync(["git", "status", "--porcelain", "-uall"], { cwd: root }).stdout).toEqual(
    before,
  )
})

test("the person's own unsaved YAML is where the agent's draft begins", async () => {
  const disk = await readFile(join(live, "factory.yaml"), "utf8")
  const digest = sha256(disk)
  const yaml = `${disk}# mine\n`
  await api("POST", "", { yaml, digest })
  const { factoryDraftDir = "" } = await start()
  const inDraft = () => readFile(join(factoryDraftDir, "factory.yaml"), "utf8")
  expect(await inDraft()).toBe(yaml)

  // Neither a draft with changes nor a file that changed since that edit is written over.
  expect((await api("POST", "", { yaml: `${disk}# other\n`, digest })).status).toBe(400)
  expect(await inDraft()).toBe(yaml)
  await api("POST", "/discard")
  await writeFile(join(live, "factory.yaml"), `${disk}# pulled\n`)
  expect((await api("POST", "", { yaml, digest })).status).toBe(400)
})

test("a browser that only watches cannot save, and a built-in factory has no draft", async () => {
  expect((await api("POST", "/save", {}, false)).status).toBe(403)
  purpose = { ...purpose, factory: "ql/delivery" }
  await expect(start()).rejects.toThrow()
})

test("a draft is read, saved and discarded without a licence; its agent needs one", () => {
  for (const action of ["", "/merge", "/save", "/discard"])
    expect(requestNeedsLicence("POST", `/api/factories/draft${action}`)).toBe(false)
  expect(requestNeedsLicence("POST", "/api/agent-runs")).toBe(true)
})
