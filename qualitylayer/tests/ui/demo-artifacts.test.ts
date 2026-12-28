// The demo's lasting artifacts: three kept by one project (one changing in two open tasks), a second
// project with one lasting artifact and a draft, a project with none; Keep and Fold in work in memory
// with the server's refusals and conflicts; the open page is a small interactive document.

import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"
import type { LastingArtifact, ProjectArtifacts } from "../../src/core/artifact/format.ts"
import { ApiError } from "../../src/ui/api.ts"
import { createDemoApi } from "../../src/ui/demo/api.ts"

const fresh = () => createDemoApi()
const projectOf = (projects: ProjectArtifacts[], id: string) => {
  const found = projects.find((p) => p.id === id)
  if (found === undefined) throw new Error(`no project ${id}`)
  return found
}
const lasting = (p: ProjectArtifacts, name: string) =>
  p.lasting.find((d) => d.name === name) as LastingArtifact

test("the fixtures: the website's three lasting artifacts, payments' one and a draft, a project with none", async () => {
  const { api } = fresh()
  const { projects } = await api.artifactsOverview()
  const web = projectOf(projects, "web")
  expect(web.lasting.map((d) => d.name)).toEqual(["app-model", "website", "workflow"])
  const model = lasting(web, "app-model")
  expect(model).toMatchObject({ title: "App Model", entry: "index.html" })
  expect(model.pages.map((p) => p.title)).toEqual(["Home", "Settings", "Verify"])
  expect(model.claudeDesign).toContain("https://")
  // One artifact changing in two open tasks, each with its pages.
  expect(model.changing.map((c) => [c.task.id, c.pages])).toEqual([
    ["sso", ["settings.html"]],
    ["tokens", ["index.html", "settings.html"]],
  ])
  for (const c of model.changing) {
    expect(["you", "work", "quiet", "stop"]).toContain(c.task.state)
    expect(c.task.title.length).toBeGreaterThan(0)
  }
  expect(lasting(web, "workflow").changing).toEqual([])
  expect(web.drafts.map((d) => [d.task.id, d.name]).sort()).toEqual([
    ["sso", "sso-settings"],
    ["tokens", "tokens-app"],
  ])
  expect(web.personal.map((d) => d.name)).toEqual(["old-sketch"])
  const pay = projectOf(projects, "pay")
  expect(pay.lasting.map((d) => d.name)).toEqual(["checkout"])
  expect(pay.drafts.map((d) => [d.name, d.draftOn?.artifact])).toEqual([
    ["receipt-retry", "checkout"],
    ["queue-sketch", undefined],
  ])
  // The website's Workflow is listed under payments too.
  expect(pay.also.map((a) => [a.project, a.artifact.name])).toEqual([["web", "workflow"]])
  expect(lasting(web, "workflow").alsoIn).toEqual(["pay"])
  for (const id of ["cli", "platform"]) {
    const none = projectOf(projects, id)
    expect(none.lasting).toEqual([])
    expect(none.drafts).toEqual([])
  }
})

test("every artifact, page and draft carries a drawn picture, so the Artifacts place shows thumbnails without a server", async () => {
  const { api } = fresh()
  const { projects } = await api.artifactsOverview()
  const pictures = projects.flatMap((p) => [
    ...p.lasting.flatMap((d) =>
      "pages" in d ? [d.thumb, ...d.pages.map((page) => page.thumb)] : [],
    ),
    ...p.drafts.flatMap((d) => [d.thumb, ...(d.pages ?? []).map((page) => page.thumb)]),
    ...p.personal.map((d) => d.thumb),
  ])
  expect(pictures.length).toBeGreaterThan(10)
  for (const picture of pictures) expect(picture).toMatch(/^data:image\/svg\+xml;utf8,/)
  // A Settings page is drawn as settings, a checkout as a form: not one picture for everything.
  expect(new Set(pictures).size).toBeGreaterThan(3)
})

test("a lasting artifact's history names the task that changed it", async () => {
  const { api } = fresh()
  const { entries, truncated } = await api.lastingHistory("web", "app-model")
  expect(truncated).toBe(false)
  expect(entries.map((e) => e.task?.title)).toEqual([
    "Rate-limit the export API",
    "Legacy CSV importer",
    undefined,
  ])
  const missing = await api.lastingHistory("web", "ghost").catch((cause) => cause)
  expect(missing).toBeInstanceOf(ApiError)
  expect((missing as ApiError).status).toBe(404)
})

test("Keep adds an artifact where it was asked to and refuses an existing name", async () => {
  const { api } = fresh()
  const request = {
    name: "queue-overview",
    title: "Queue overview",
    purpose: "The queue.",
    where: "repository" as const,
    from: { task: "queue", draft: "queue-sketch" },
  }
  expect(await api.keepArtifact("pay", request)).toMatchObject({
    where: "repository",
    path: ".qualitylayer/artifacts/queue-overview",
  })
  const { projects } = await api.artifactsOverview()
  expect(projectOf(projects, "pay").lasting.map((d) => d.name)).toEqual([
    "checkout",
    "queue-overview",
  ])
  for (const bad of [
    request,
    { ...request, name: "Bad Name" },
    { ...request, name: "ok", title: " " },
    { ...request, name: "ok", claudeDesign: "http://claude.ai/d" },
    { ...request, name: "ok", from: { task: "queue", draft: "ghost" } },
    { ...request, name: "ok", where: "mac" as const, from: { personal: "old-sketch" } },
  ]) {
    const refused = await api.keepArtifact("pay", bad).catch((cause) => cause)
    expect(refused, JSON.stringify(bad)).toBeInstanceOf(ApiError)
    expect((refused as ApiError).status).toBe(400)
  }
  // On this computer it becomes a personal artifact.
  await api.keepArtifact("pay", { ...request, name: "queue-mac", where: "mac" })
  expect(
    projectOf((await api.artifactsOverview()).projects, "pay").personal.map((d) => d.name),
  ).toEqual(["queue-mac"])
})

test("a reset brings the artifacts back as they were", async () => {
  const demo = fresh()
  await demo.api.keepArtifact("pay", {
    name: "extra",
    title: "Extra",
    purpose: "",
    where: "repository",
    from: { task: "queue", draft: "queue-sketch" },
  })
  demo.reset()
  const { projects } = await demo.api.artifactsOverview()
  expect(projectOf(projects, "pay").lasting.map((d) => d.name)).toEqual(["checkout"])
  expect(lasting(projectOf(projects, "web"), "app-model").changing).toHaveLength(2)
})

test("the open artifact is a page that clicks through: a counter, a switch, links to its other pages", async () => {
  const { api } = fresh()
  const { projects } = await api.artifactsOverview()
  const model = lasting(projectOf(projects, "web"), "app-model")
  const html = await api.artifactPage(
    { scope: "project", id: "web" },
    model.pages[0]?.file as string,
  )
  expect(html).toContain("<title>Home</title>")
  expect(html).toContain('href="settings.html"')
  expect(html).toContain('data-screen-label="1 Counter"')
  // The bridge catches errors before the page's own script runs.
  expect(html.indexOf("runtime-error")).toBeGreaterThan(0)
  expect(html.indexOf("runtime-error")).toBeLessThan(html.indexOf("Counter"))
  expect(html).toContain("ql:artifact-mode")
  // The page's own script, run against a stand-in document, does what its buttons say.
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1] as string)
    .find((text) => text.includes('getElementById("plus")')) as string
  expect(script).toBeDefined()
  type Node = {
    textContent: string
    classes: Set<string>
    attrs: Record<string, string>
    click?: () => void
    addEventListener(name: string, handler: () => void): void
    classList: { toggle(name: string, on: boolean): void }
    setAttribute(name: string, value: string): void
  }
  const nodes = new Map<string, Node>()
  const node = (id: string): Node => {
    let found = nodes.get(id)
    if (found === undefined) {
      const made: Node = {
        textContent: "",
        classes: new Set(),
        attrs: {},
        addEventListener(_name, handler) {
          made.click = handler
        },
        classList: {
          toggle(name, on) {
            if (on) made.classes.add(name)
            else made.classes.delete(name)
          },
        },
        setAttribute(name, value) {
          made.attrs[name] = value
        },
      }
      nodes.set(id, made)
      found = made
    }
    return found
  }
  runInNewContext(script, { document: { getElementById: node }, String })
  const click = (id: string) => {
    const target = node(id)
    // The handler runs with the element as `this`, as a browser calls it.
    target.click?.call(target)
  }
  click("plus")
  click("plus")
  expect(node("n").textContent).toBe("2")
  click("mode")
  expect(node("mode").textContent).toBe("Notifications on")
  expect(node("mode").attrs["aria-pressed"]).toBe("true")
  expect(node("mode").classes.has("on")).toBe(true)
  click("mode")
  expect(node("mode").textContent).toBe("Notifications off")
  // A task's draft is a page too, marked as a draft.
  const draft = await api.artifactPage(
    { scope: "task", id: "sso" },
    "artifacts/sso-settings/settings.html",
  )
  expect(draft).toContain("This page is a draft")
})
