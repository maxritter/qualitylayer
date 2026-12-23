// The website's pictures draw the real step pages from the gallery's own documents (demo/website-gallery.ts).
// What the pictures show must be what a real task shows: the same points at every stage of the last stop.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { websiteGalleryApi, websiteMoment } = await import("../../src/ui/demo/website-gallery.ts")
const { TASK_FILES } = await import("../../src/ui/demo/task/index.ts")
const { stepDocumentOf } = await import("../../src/ui/step-page/document.ts")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

type Scene = "verify-checking" | "verify"

/** What the page of a scene is given: the gallery's task, its document of the step and its cut. */
async function inputs(scene: Scene) {
  const step = "verify"
  const { api } = createDemoApi(() => {}, undefined, undefined, websiteMoment(scene))
  const gallery = websiteGalleryApi(api, scene)
  const task = await gallery.task(DEMO_TASK_ID)
  const document = stepDocumentOf(task, step)
  if (document === null) throw new Error(`no ${step} document`)
  const sections = await gallery.sections(DEMO_TASK_ID, TASK_FILES[step])
  return { gallery, task, document, sections }
}

describe("the gallery cuts its documents as the server does", () => {
  test("the Verify file is cut into the schema's lead sections, with no agents' section", async () => {
    const { sections } = await inputs("verify")
    const shown = (title: string) => sections.sections.find((s) => s.title === title)?.show
    expect(shown("Why")).toBe("lead")
    expect(shown("Done means")).toBe("lead")
    expect(shown("Ship steps")).toBeUndefined()
  })
})

/** The points of the last stop as its page lists them, with their state. */
async function proofOf(scene: Scene | "pull-request") {
  const { api } = createDemoApi(() => {}, undefined, undefined, websiteMoment(scene))
  const gallery = websiteGalleryApi(api, scene)
  const stop = (await gallery.task(DEMO_TASK_ID)).stops?.verify
  if (!stop) throw new Error(`no last stop in ${scene}`)
  const walk = await gallery.walkthrough?.(DEMO_TASK_ID)
  return { stop, points: stop.proof.map((row) => row.point), walk }
}

describe("the pictures of the last stop", () => {
  test("while agents check, the points in work read as checking beside the proven ones", async () => {
    const { stop } = await proofOf("verify-checking")
    const states = stop.proof.map((row) => row.state)
    expect(stop.state).toBe("working")
    expect(new Set(states)).toEqual(new Set(["proven", "checking"]))
    const proven = states.filter((state) => state === "proven").length
    expect(stop.facts?.words).toStartWith(`${proven} of ${states.length} proven`)
  })

  test("the review and the pull request list the same points, all proven, as the walkthrough does", async () => {
    for (const scene of ["verify", "pull-request"] as const) {
      const { stop, points, walk } = await proofOf(scene)
      expect(points.length, scene).toBeGreaterThan(0)
      expect(
        stop.proof.every((row) => row.state === "proven" || row.state === "confirmed"),
        scene,
      ).toBe(true)
      expect((walk?.points ?? []).map((point) => point.n)).toEqual(points)
    }
    const { gallery } = await inputs("verify")
    expect((await gallery.doc(DEMO_TASK_ID, TASK_FILES.verify)).markdown).not.toContain(
      "waits for your confirmation",
    )
  })
})
