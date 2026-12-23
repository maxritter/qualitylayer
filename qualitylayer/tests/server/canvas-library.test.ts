import { afterAll, expect, test } from "bun:test"
import { artifactWorkspaceRead, artifactWorkspaceWrite } from "../../src/server/artifacts.ts"
import { artifactRevisionPage } from "../../src/server/artifacts-workspace.ts"
import { canvasRoute } from "../../src/server/serve-artifact-canvas.ts"
import type { ArtifactRouteContext } from "../../src/server/serve-artifacts.ts"
import { config, page, type Repo, world } from "../helpers/lastingWorld.ts"

const w = await world()
afterAll(() => w.cleanup())

const html = page("Checkout", '<main id="pay" data-screen-label="Payment"><h1>Pay</h1></main>')
const canvas = (repo: Repo, file: string) => async (method: string, body?: unknown) => {
  const url = new URL(`http://app/api/projects/${repo.ref.id}/artifacts/file/canvas`)
  const request = new Request(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
  const rc = {
    ctx: repo.ctx,
    scope: "project",
    id: repo.ref.id,
    rest: [file, "canvas"],
    method,
    request,
    url,
    mayChange: true,
  } as unknown as ArtifactRouteContext
  // biome-ignore lint/suspicious/noExplicitAny: the route's JSON
  return (await (await canvasRoute(rc, file, "canvas"))?.json()) as any
}

test("a lasting artifact's canvas takes a variation, and Git sees nothing of it", async () => {
  const repo = await w.repo("shop")
  const file = ".qualitylayer/artifacts/checkout/index.html"
  await repo.write({
    ".qualitylayer/artifacts/checkout/artifact.json": config({ entry: "index.html" }),
    [file]: html,
  })
  await repo.commit("the checkout")
  await repo.task("Known project") // a project is known once it has a task
  const before = await repo.git("status", "--porcelain", "-uall")
  const ask = canvas(repo, file)
  const seen = await ask("GET")
  expect(seen).toMatchObject({ ok: true, variations: [], canUndo: false })
  expect(seen.screens.map((screen: { title: string }) => screen.title)).toEqual(["Payment"])
  const forked = await ask("POST", {
    kind: "fork",
    from: "main",
    expected: seen.revision,
    sourceRevision: seen.sourceRevision,
  })
  expect(forked).toMatchObject({ ok: true, variations: [{ basedOn: seen.sourceRevision }] })
  expect((await ask("GET")).variations).toHaveLength(1)
  expect(await Bun.file(`${repo.dir}/${file}`).text()).toBe(html)
  expect(await repo.git("status", "--porcelain", "-uall")).toBe(before)
})

test("every change of a lasting artifact is a revision that opens and comes back", async () => {
  const repo = await w.repo("history")
  const file = ".qualitylayer/artifacts/checkout/index.html"
  await repo.write({
    ".qualitylayer/artifacts/checkout/artifact.json": config({ entry: "index.html" }),
    [file]: html,
  })
  await repo.task("Known project")
  const history = async () => {
    const read = await artifactWorkspaceRead(repo.ctx, "project", repo.ref.id, file, "history")
    if (!read.ok) throw Error(read.error.message)
    return read.data as {
      revisions: { id: string; revision: string }[]
      current: { revision: string }
    }
  }
  const first = (await history()).revisions
  expect(first).toHaveLength(1)
  await repo.write({ [file]: html.replace("Pay<", "Pay now<") }) // an agent's own edit, never shown
  const both = await history()
  expect(both.revisions).toHaveLength(2)
  expect((await history()).revisions).toHaveLength(2) // reading again adds nothing
  const opened = await artifactRevisionPage(
    repo.ctx,
    "project",
    repo.ref.id,
    file,
    first[0]?.id ?? "",
  )
  expect(opened.ok && opened.data.html).toContain("<h1>Pay</h1>")
  const write = (body: Record<string, unknown>) =>
    artifactWorkspaceWrite(repo.ctx, "project", repo.ref.id, file, {
      expected: both.current.revision,
      ...body,
    })
  expect((await write({ action: "deleteDraft" })).ok).toBe(false)
  expect((await write({ action: "restore", id: first[0]?.id })).ok).toBe(true)
  expect(await Bun.file(`${repo.dir}/${file}`).text()).toBe(html)
})

test("a lasting artifact that is the project's own source stays read-only", async () => {
  const repo = await w.repo("linked")
  await repo.write({
    ".qualitylayer/artifacts/site/artifact.json": config({ source: "web" }),
    "web/index.html": html,
  })
  await repo.task("Known project")
  const file = ".qualitylayer/artifacts/site/index.html"
  const ask = canvas(repo, file)
  const seen = await ask("GET")
  expect(seen.ok).toBe(true)
  const refused = await ask("POST", {
    kind: "note",
    text: "x",
    page: "Explore",
    expected: seen.revision,
  })
  expect(JSON.stringify(refused)).toContain("read-only here")
  const written = await artifactWorkspaceWrite(repo.ctx, "project", repo.ref.id, file, {
    action: "write",
    expected: seen.sourceRevision,
    html: page("Other"),
  })
  expect(written.ok).toBe(false)
  expect(await Bun.file(`${repo.dir}/web/index.html`).text()).toBe(html)
})
