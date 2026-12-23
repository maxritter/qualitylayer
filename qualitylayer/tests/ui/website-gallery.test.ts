import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import {
  WEBSITE_LOOKS,
  WEBSITE_SCENES,
  websiteGalleryApi,
  websiteMoment,
  websiteScene,
} from "../../src/ui/demo/website-gallery.ts"

const rtl = await mountDom()
afterAll(() => unmountDom(rtl))

import { mountDom, unmountDom } from "../helpers/dom.ts"

const PEOPLE_FILES: Record<string, true> = {
  "01-plan.md": true,
  "02-implement.md": true,
  "03-verify.md": true,
}

describe("website screenshot fixtures", () => {
  test("the public local artifact uses operations screens without changing the ordinary demo", async () => {
    const clock = spyOn(Date, "now").mockReturnValue(1792180000000)
    try {
      const { api } = createDemoApi()
      const original = await api.artifactsOverview()
      const originalModel = original.projects
        .find((p) => p.id === "web")
        ?.lasting.find((d) => d.name === "app-model")
      if (!originalModel || !("pages" in originalModel)) throw new Error("missing demo model")
      const originalHistory = await api.lastingHistory("web", "app-model")
      for (const scene of ["artifacts", "artifacts-open"] as const) {
        const gallery = websiteGalleryApi(api, scene)
        const overview = await gallery.artifactsOverview()
        const model = overview.projects
          .find((p) => p.id === "web")
          ?.lasting.find((d) => d.name === "app-model")
        if (!model || !("pages" in model)) throw new Error("missing public model")
        expect(model.title).toBe("Operations App Model")
        expect(model.purpose).toContain("illustrative local artifact")
        expect(model.pages.map((p) => p.page)).toEqual(originalModel.pages.map((p) => p.page))
        expect(model.pages.map((p) => p.title)).toEqual([
          "Plan and limits",
          "Billing mode",
          "Invoice preview",
        ])
        expect(model.changing).toEqual(originalModel.changing)
        for (const project of overview.projects) {
          for (const entry of project.lasting)
            if ("pages" in entry) expect(entry.claudeDesign).toBeUndefined()
          for (const entry of project.also) expect(entry.artifact.claudeDesign).toBeUndefined()
        }
        const history = await gallery.lastingHistory("web", "app-model")
        expect(history.entries.map(({ sha, at, task }) => ({ sha, at, task }))).toEqual(
          originalHistory.entries.map(({ sha, at, task }) => ({ sha, at, task })),
        )
        expect(history.entries.at(-1)?.subject).toContain("Operations App Model")
        for (const theme of ["light", "dark"]) {
          document.documentElement.style.colorScheme = theme
          for (const page of model.pages) {
            const html = await gallery.artifactPage({ scope: "project", id: "web" }, page.file)
            expect(html).toContain(
              page.page === "settings.html"
                ? "Billing mode"
                : page.page === "verify.html"
                  ? "Invoice preview"
                  : "Plan and limits",
            )
            expect(html).not.toMatch(/Clicked|Notifications off|id="plus"/)
          }
        }
      }
      expect(await api.artifactsOverview()).toEqual(original)
      expect(await api.lastingHistory("web", "app-model")).toEqual(originalHistory)
      expect(originalModel.claudeDesign).toContain("https://claude.ai/design/")
      const first = originalModel.pages[0]
      if (!first) throw new Error("missing ordinary entry page")
      expect(await api.artifactPage({ scope: "project", id: "web" }, first.file)).toContain(
        "Clicked",
      )
    } finally {
      clock.mockRestore()
      document.documentElement.style.colorScheme = ""
    }
  })

  test("the ordinary demo keeps its existing adapter", () => {
    const { api } = createDemoApi(() => {})
    expect(websiteScene("?gallery=unknown")).toBeUndefined()
    expect(websiteGalleryApi(api, undefined)).toBe(api)
  })

  test("every advertised scene supplies documents without internal release work", async () => {
    for (const scene of WEBSITE_SCENES) {
      const { api } = createDemoApi(() => {}, undefined, undefined, websiteMoment(scene))
      const gallery = websiteGalleryApi(api, scene)
      const task = await gallery.task(DEMO_TASK_ID)
      const rows = await gallery.tasks()
      const written = task.docs.filter((doc) => doc.exists && doc.name in PEOPLE_FILES)
      const docs = await Promise.all(written.map((doc) => gallery.doc(task.id, doc.name)))
      expect(JSON.stringify({ task, rows, docs })).not.toMatch(
        /beta[. -]?2[67]|Stop hook keeps|qualitylayer wait/i,
      )
      expect(rows.length).toBeGreaterThan(5)
      expect(docs.every((doc) => doc.markdown.length > 100)).toBe(true)
    }
  })

  test("the scenes show different developer problems and billing proof", async () => {
    const read = async (scene: "plan-questions" | "verify") => {
      const { api } = createDemoApi(() => {}, undefined, undefined, websiteMoment(scene))
      return websiteGalleryApi(api, scene)
    }
    expect(JSON.stringify(await (await read("plan-questions")).task(DEMO_TASK_ID))).toMatch(
      /webhook/i,
    )
    const review = await read("verify")
    expect(JSON.stringify(await review.walkthrough?.(DEMO_TASK_ID))).toMatch(/prorat|usage/i)
  })

  test("the example work is four separate projects with their own colors and tasks", async () => {
    const names = ["acme/billing", "acme/notifications", "acme/identity", "acme/jobs"]
    for (const scene of WEBSITE_SCENES) {
      const { api } = createDemoApi(() => {}, undefined, undefined, websiteMoment(scene))
      const gallery = websiteGalleryApi(api, scene)
      const projects = await gallery.projects()
      expect(projects.map((p) => p.name).sort()).toEqual([...names].sort())
      const rows = await gallery.tasks()
      // Every project has work in it, and every row names a project the list has, under the same name.
      for (const project of projects)
        expect(rows.some((row) => row.project === project.id)).toBe(true)
      for (const row of rows)
        expect(projects.find((p) => p.id === row.project)?.name).toBe(row.projectName)
      // The sidebar shows what waits on the person, what an agent works on, and what is done.
      expect(rows.some((row) => row.action !== null)).toBe(true)
      expect(rows.some((row) => row.session?.state === "busy")).toBe(true)
      expect(rows.some((row) => row.stage === "shipped")).toBe(true)
      // The open task is one of the rows, in the project its header names.
      const open = await gallery.task(DEMO_TASK_ID)
      expect(rows.find((row) => row.id === DEMO_TASK_ID)?.project).toBe(open.project)
      expect(JSON.stringify({ projects, rows })).not.toMatch(
        /acme\/(payments|web|platform)|tools\/cli/,
      )
    }
  })

  test("the projects keep a stable order in the App's one quiet default color, with none hidden", () => {
    expect(WEBSITE_LOOKS.order).toHaveLength(4)
    // No picked colors: the pictures show what a new install shows, every project in slate.
    for (const id of WEBSITE_LOOKS.order) {
      expect(WEBSITE_LOOKS.projects[id]?.color).toBeUndefined()
      expect(WEBSITE_LOOKS.projects[id]?.hidden).toBeUndefined()
    }
  })

  test("the Artifacts place lists the same projects under the same names", async () => {
    const { api } = createDemoApi(() => {}, undefined, undefined, websiteMoment("artifacts"))
    const gallery = websiteGalleryApi(api, "artifacts")
    const { projects } = await gallery.artifactsOverview()
    const names = (await gallery.projects()).map((p) => p.name).sort()
    expect(projects.map((p) => p.name).sort()).toEqual(names)
    expect(projects.some((p) => p.lasting.length > 0)).toBe(true)
    expect(projects.some((p) => p.drafts.length > 0)).toBe(true)
  })
})

test("the public Verify review opts into the current decision layout with matching billing evidence", async () => {
  const { turnLayoutFor } = await import("../../src/ui/turn/YourTurn.tsx")
  const { api } = createDemoApi()
  const gallery = websiteGalleryApi(api, "verify")
  const task = await gallery.task(DEMO_TASK_ID)
  expect(gallery.currentTurnLayout).toBe(true)
  expect(turnLayoutFor("03-verify.md", gallery)).toBe(true)
  expect(turnLayoutFor("03-verify.md", api)).toBe(true)
  expect(task.items?.filter((item) => item.state === "open")).toEqual([])
  const proof = task.stops?.verify?.proof ?? []
  expect(proof.length).toBeGreaterThan(0)
  expect(proof.filter((row) => row.state !== "proven")).toEqual([])
  // Every row opens what was recorded for it.
  for (const { file, kind } of proof.flatMap((row) => row.evidence)) {
    if (kind === "output") {
      expect(await gallery.record(task.id, file), file).not.toBe("")
      continue
    }
    const evidence = await gallery.evidence(task.id, file.replace(/^evidence\//, ""))
    expect(evidence.kind, file).toBe("image")
  }
})
