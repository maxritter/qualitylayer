// The Studio's pages: a factory's own, one given to Standard, a text that changed on disk, and the
// line that names a new page in factory.yaml.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { parse } from "yaml"
import type { FactoryBrowserApi, FactoryDraftPayload } from "../../src/factory-contracts.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { FactoryPage } = await import("../../src/ui/factory/FactoryPage.tsx")
const { addStagePageInYaml } = await import("../../src/ui/factory/factory-helpers.ts")
const { resetDrafts } = await import("../../src/ui/factory/factory-drafts.ts")
const { demoFactoryApi, demoStandardDefaultsApi } = await import("../../src/ui/demo/factory-api.ts")

beforeEach(() => resetDrafts())
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()

async function studio(factoryId: string, api: Partial<FactoryBrowserApi> = {}) {
  const view = rtl.render(
    <FactoryPage
      projectId="platform"
      projectName="platform"
      initialFactoryId={factoryId}
      projects={[{ id: "platform", name: "platform" }]}
      api={{ ...demoFactoryApi, ...api }}
      defaultsApi={demoStandardDefaultsApi}
    />,
  )
  const open = async (stage: string) => {
    await rtl.waitFor(() =>
      expect(view.container.querySelector(`[data-bp-node="${stage}"]`)).not.toBeNull(),
    )
    rtl.fireEvent.click(view.container.querySelector(`[data-bp-node="${stage}"]`) as Element)
  }
  const area = async () =>
    (await view.findByRole("textbox", { name: /^Outline of the/ })) as HTMLTextAreaElement
  const save = () => rtl.fireEvent.click(view.getByRole("button", { name: "Save" }))
  return { view, open, area, save }
}

describe("a factory's own page", () => {
  test("lists its sections, and a save writes the page through the factory's draft", async () => {
    const drafts: FactoryDraftPayload[] = []
    const { view, open, area, save } = await studio("acme-delivery", {
      commitDraft: (draft) => {
        drafts.push(draft)
        return demoFactoryApi.commitDraft(draft)
      },
    })
    await open("plan")
    const list = await view.findByTestId("factory-page-sections")
    expect(text(list)).toContain("API changesonly if an endpoint changes")
    rtl.fireEvent.click(rtl.within(list).getByRole("button", { name: "Edit page" }))
    const field = await area()
    const { value } = field
    rtl.fireEvent.change(field, { target: { value: `${value}\n## Costs (colums: a)\n` } })
    expect(text(view.getByTestId("factory-page-editor"))).toContain('Did you mean "columns: a"?')
    expect((view.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
    rtl.fireEvent.change(field, { target: { value: `${value}\n## Costs (facts)\n` } })
    save()
    await rtl.waitFor(() => expect(drafts).toHaveLength(1))
    expect(drafts[0]?.files.map(({ relPath }) => relPath)).toEqual(["pages/plan.md"])
    expect(drafts[0]?.files[0]?.content).toEndWith("## Costs (facts)\n")
  })
})

describe("the page beside its outline", () => {
  test("comes to the section at the cursor, and a pointer that rests does not take it back", async () => {
    const shown: string[] = []
    const real = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      shown.push(this.getAttribute("data-section") ?? "")
    }
    try {
      const { view, open, area } = await studio("acme-delivery")
      await open("plan")
      const list = await view.findByTestId("factory-page-sections")
      rtl.fireEvent.click(rtl.within(list).getByRole("button", { name: "Edit page" }))
      const field = await area()
      const value = `${field.value}\n## Costs (facts)\n`
      rtl.fireEvent.change(field, { target: { value } })
      field.setSelectionRange(value.length - 3, value.length - 3)
      rtl.fireEvent.select(field)
      const lit = () => view.container.querySelector("[data-lit]")?.getAttribute("data-section")
      await rtl.waitFor(() => expect(shown).toEqual(["Costs"]))
      const summary = view.container.querySelector('[data-section="Summary"]') as Element
      // A menu that closes over the page enters the section below the pointer without a move.
      rtl.fireEvent.pointerEnter(summary)
      expect(lit()).toBe("Costs")
      rtl.fireEvent.pointerMove(summary)
      expect(lit()).toBe("Summary")
      expect(shown).toEqual(["Costs"])
    } finally {
      Element.prototype.scrollIntoView = real
    }
  })
})

describe("a page for Standard", () => {
  test("starts from Standard's sections, is used once saved, and can be removed", async () => {
    const { view, area, save } = await studio("ql/standard")
    const row = async () => (await view.findAllByTestId("standard-page-row"))[0] as HTMLElement
    expect(text(await row())).toContain("Standard's sections.")
    const menu = async (item: RegExp) => {
      rtl.fireEvent.click(rtl.within(await row()).getByRole("button", { name: "Edit page" }))
      rtl.fireEvent.click(await view.findByRole("menuitem", { name: item }))
    }
    await menu(/For this repository/)
    expect((await area()).value).toStartWith("# Plan\n\n## Summary\n")
    save()
    await rtl.waitFor(() =>
      expect(text(view.getByTestId("factory-page-editor"))).not.toContain("Unsaved"),
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Back to Blueprint" }))
    expect(text(await row())).toContain("This repository's page. New tasks use it.")
    await menu(/Remove this repository's page/)
    await rtl.waitFor(async () => expect(text(await row())).toContain("Standard's sections."))
  })

  const plan = {
    surface: "plan",
    place: "repository",
    file: ".qualitylayer/pages/plan.md",
    text: "# Plan\n\n## Theirs\n",
    digest: "two",
  } as const
  async function choose(view: Awaited<ReturnType<typeof studio>>["view"], item: RegExp) {
    const [row] = await view.findAllByTestId("standard-page-row")
    rtl.fireEvent.click(rtl.within(row as HTMLElement).getByRole("button", { name: "Edit page" }))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: item }))
  }

  test("an unsaved new page still expects no file after reopening and typing", async () => {
    const first = await studio("ql/standard", {
      sharedPages: async () => [{ ...plan, text: null, digest: null }],
    })
    await choose(first.view, /For this repository/)
    rtl.fireEvent.change(await first.area(), { target: { value: "# Plan\n\n## Mine\n" } })
    first.view.unmount()
    const writes: (string | null)[] = []
    const { view, area, save } = await studio("ql/standard", {
      sharedPages: async () => [plan],
      writeSharedPage: async (_, write) => {
        writes.push(write.expectedDigest)
        return { conflict: true, page: plan }
      },
    })
    await choose(view, /For this repository/)
    expect((await area()).value).toContain("Mine")
    rtl.fireEvent.change(await area(), { target: { value: "# Plan\n\n## Mine again\n" } })
    save()
    await view.findByTestId("factory-page-notice")
    expect(writes).toEqual([null])
  })

  test("a conflicting removal reports the file and refreshes it for a new decision", async () => {
    let digest = "one"
    const writes: (string | null)[] = []
    const { view } = await studio("ql/standard", {
      sharedPages: async () => [{ ...plan, digest }],
      writeSharedPage: async (_, write) => {
        writes.push(write.expectedDigest)
        digest = plan.digest
        return { conflict: true, page: plan }
      },
    })
    await choose(view, /Remove this repository/)
    expect(text(await view.findByRole("alert"))).toContain(plan.file + " changed on disk.")
    await choose(view, /Remove this repository/)
    await rtl.waitFor(() => expect(writes).toEqual(["one", "two"]))
  })

  test("a page that changed on disk asks which text stays", async () => {
    const theirs = {
      surface: "plan",
      place: "repository",
      file: ".qualitylayer/pages/plan.md",
    } as const
    let disk = { text: "# Plan\n\n## Ours\n", digest: "one" }
    const { view, open, area, save } = await studio("ql/standard", {
      sharedPages: async () => [{ ...theirs, ...disk }],
      writeSharedPage: async (_scope, write) => {
        if (write.expectedDigest !== disk.digest)
          return { conflict: true, page: { ...theirs, ...disk } }
        disk = { text: write.text ?? "", digest: "three" }
        return { saved: true }
      },
    })
    await open("plan")
    const [row] = await view.findAllByTestId("standard-page-row")
    rtl.fireEvent.click(rtl.within(row as HTMLElement).getByRole("button", { name: "Edit page" }))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /For this repository/ }))
    rtl.fireEvent.change(await area(), { target: { value: "# Plan\n\n## Mine\n" } })
    disk = { text: "# Plan\n\n## Theirs\n", digest: "two" }
    save()
    const notice = await view.findByTestId("factory-page-notice")
    expect(text(notice)).toContain(".qualitylayer/pages/plan.md changed on disk.")
    expect(disk.text).toContain("Theirs")
    rtl.fireEvent.click(rtl.within(notice).getByRole("button", { name: "Write mine over it" }))
    await rtl.waitFor(() => expect(disk.text).toContain("Mine"))
    expect(view.queryByTestId("factory-page-notice")).toBeNull()
  })
})

describe("naming a new page in factory.yaml", () => {
  const yaml = (own: string) => `# acme
blueprint:
  stages:
    plan:
      worker: planner # reads first
      to: implement
${own}
    implement:
      worker: builder
x-qualitylayer:
  profile: 1
`
  test.each([
    ["none yet", ""],
    ["on one line", "      x-qualitylayer: { surface: plan, memory: auto }"],
    ["over several lines", "      x-qualitylayer:\n        surface: plan\n        memory: auto"],
  ])("with x-qualitylayer %s", (_name, own) => {
    const before = yaml(own)
    const after = addStagePageInYaml(before, "plan", "pages/plan.md")
    const { blueprint, ...rest } = parse(after)
    const was = parse(before)
    expect(blueprint.stages.plan).toEqual({
      ...was.blueprint.stages.plan,
      "x-qualitylayer": {
        ...was.blueprint.stages.plan["x-qualitylayer"],
        page: "pages/plan.md",
      },
    })
    expect(blueprint.stages.implement).toEqual(was.blueprint.stages.implement)
    expect(rest).toEqual({ "x-qualitylayer": { profile: 1 } })
    expect(after).toContain("# reads first")
  })

  const extending = (own: string) =>
    `name: acme\nblueprint:\n  extends: ql/standard # ours\n  x-qualitylayer: { requires: "^1" }\n${own}`
  test.each([
    ["no stage", ""],
    ["another stage", "  stages:\n      implement:\n        worker: builder\n"],
  ])("in a factory that extends another one and names %s", (_name, own) => {
    const after = parse(addStagePageInYaml(extending(own), "plan", "pages/plan.md"))
    const was = parse(extending(own))
    expect(after.blueprint).toEqual({
      ...was.blueprint,
      stages: { ...was.blueprint.stages, plan: { "x-qualitylayer": { page: "pages/plan.md" } } },
    })
  })

  test("the stages stand in the order they were given a page, below what the factory extends", () => {
    const added = ["plan", "verify"].reduce(
      (text, stage) => addStagePageInYaml(text, stage, `pages/${stage}.md`),
      extending(""),
    )
    expect(added).toBe(
      extending(
        "  stages:\n    plan:\n      x-qualitylayer: { page: pages/plan.md }\n    verify:\n      x-qualitylayer: { page: pages/verify.md }\n",
      ),
    )
  })

  test("a definition on one line is left to the person", () => {
    for (const own of ["  stages: {}\n", "  stages:\n    plan: { worker: planner }\n"])
      expect(() => addStagePageInYaml(extending(own), "plan", "pages/plan.md")).toThrow(
        "page: pages/plan.md",
      )
  })
})
