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
const { createFactoryBrowserApi } = await import("../../src/ui/api-factories.ts")
const { ProjectLooksContext } = await import("../../src/ui/sidebar/look-context.tsx")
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
  const area = async () => {
    const editor = await view.findByTestId("factory-page-editor")
    const toggle = rtl.within(editor).queryByRole("button", { name: "Edit Markdown" })
    if (toggle) rtl.fireEvent.click(toggle)
    return (await view.findByRole("textbox", { name: /^Outline of the/ })) as HTMLTextAreaElement
  }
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
    rtl.fireEvent.change(field, { target: { value: `${value}\n## Costs (only when needed)\n` } })
    expect(text(view.getByTestId("factory-page-editor"))).toContain('Write "only if needed"')
    expect((view.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
    rtl.fireEvent.change(field, { target: { value: `${value}\n## Costs\n` } })
    save()
    await rtl.waitFor(() => expect(drafts).toHaveLength(1))
    expect(drafts[0]?.files.map(({ relPath }) => relPath)).toEqual(["pages/plan.md"])
    expect(drafts[0]?.files[0]?.content).toEndWith("## Costs\n")
  })
})

describe("factory.yaml in the Studio", () => {
  const yaml = async (view: ReturnType<typeof rtl.render>) => {
    rtl.fireEvent.click(await view.findByRole("button", { name: "YAML" }))
    return (await view.findByRole("textbox", { name: /factory\.yaml/ })) as HTMLTextAreaElement
  }
  const change = (field: HTMLTextAreaElement, value: string) =>
    rtl.fireEvent.change(field, { target: { value } })

  test("a save that is refused lists what is wrong and where, as Validate does", async () => {
    const realFetch = globalThis.fetch
    const error = { code: "validation_failed", message: "Factory draft failed validation." }
    const problem = { message: "Flow sequence must end with a ]", file: "factory.yaml", line: 3 }
    globalThis.fetch = (async () =>
      Response.json(
        { ok: false, error, diagnostics: [problem] },
        { status: 422 },
      )) as unknown as typeof fetch
    try {
      const { commitDraft } = createFactoryBrowserApi()
      const { view, save } = await studio("acme-delivery", { commitDraft })
      change(await yaml(view), "worker: [broken\n")
      save()
      await view.findByText(/Flow sequence must end with a \]/)
      expect(text(view.container)).toContain("Not valid · 1 problem in this text")
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test("a new name shows in the header once it is saved", async () => {
    const { view, save } = await studio("acme-delivery", {
      commitDraft: async (draft) => {
        const saved = await demoFactoryApi.commitDraft(draft)
        return "conflict" in saved ? saved : { ...saved, spec: { ...saved.spec, name: "Renamed" } }
      },
    })
    const field = await yaml(view)
    await rtl.waitFor(() => expect(field.value).not.toBe(""))
    change(field, `${field.value}\n`)
    save()
    await rtl.waitFor(() =>
      expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Renamed"),
    )
  })
})

test("the factories say a project's name as the person set it", async () => {
  const view = rtl.render(
    <ProjectLooksContext.Provider
      value={{ order: [], projects: { platform: { label: "Harbour" } } }}
    >
      <FactoryPage
        projectId="platform"
        projects={[{ id: "platform", name: "platform" }]}
        showDirectory
        api={demoFactoryApi}
      />
    </ProjectLooksContext.Provider>,
  )
  await rtl.waitFor(() => expect(text(view.container)).toContain("Harbour"))
  expect(text(view.container)).not.toContain("platform")
})

describe("editing the sections", () => {
  test("adds, edits, moves and removes a section, keeping hints, conditions, blocks and groups", async () => {
    const { view, open, area } = await studio("acme-delivery")
    await open("plan")
    const list = await view.findByTestId("factory-page-sections")
    rtl.fireEvent.click(rtl.within(list).getByRole("button", { name: "Edit page" }))
    const editor = rtl.within(await view.findByTestId("factory-page-editor"))
    const click = (name: string) => rtl.fireEvent.click(editor.getByRole("button", { name }))
    const fill = (name: string, value: string) =>
      rtl.fireEvent.change(editor.getByLabelText(name), { target: { value } })
    expect(editor.queryByText("Sample content")).toBeNull()
    click("Add section")
    const last = editor.getAllByLabelText(/^Title \d+$/).at(-1) as HTMLInputElement
    expect(last.value).toBe("New section")
    rtl.fireEvent.change(last, { target: { value: "Summary" } })
    expect(editor.getByRole("alert").textContent).toContain("already used")
    expect((editor.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
    rtl.fireEvent.change(last, { target: { value: "Costs" } })
    fill("Hint for Costs", "Give the price.\nIn euros.")
    click("Options for Costs")
    fill("Only if for Costs", "the price changes")
    fill("Block for Costs", "local/api-diff-card")
    click("Move Costs up")
    const source = (await area()).value
    expect(source).toContain(
      "## Costs (block: local/api-diff-card, only if the price changes)\n\nGive the price.\nIn euros.",
    )
    expect(source.indexOf("## Costs")).toBeLessThan(source.indexOf("## Rollout"))
    expect(source.indexOf("# Operations")).toBeLessThan(source.indexOf("## Costs"))
    click("Edit sections")
    click("Move Costs down")
    click("Remove Costs")
    expect((await area()).value).not.toContain("## Costs")
    click("Start from Standard")
    expect((await area()).value).not.toContain("API changes")
    click("Undo")
    expect((await area()).value).toContain("API changes")
  })

  test("only the sections that move are editable on Implement", async () => {
    const { view, open, area } = await studio("acme-delivery")
    await open("implement")
    const list = await view.findByTestId("factory-page-sections")
    rtl.fireEvent.click(rtl.within(list).getByRole("button", { name: "Edit page" }))
    const editor = rtl.within(await view.findByTestId("factory-page-editor"))
    expect(
      editor.getAllByLabelText(/^Title \d+$/).map((el) => (el as HTMLInputElement).value),
    ).toEqual(["How to try it", "Where to look first"])
    rtl.fireEvent.change(editor.getByLabelText("Hint for How to try it"), {
      target: { value: "Show an example." },
    })
    expect((await area()).value).toContain("Show an example.")
  })

  test("details show the gate sentence and the next stop includes the build sections", async () => {
    const { view, open } = await studio("acme-delivery")
    for (const stage of ["plan", "implement", "verify"]) {
      await open(stage)
      rtl.fireEvent.click(view.getByRole("button", { name: "Stage details" }))
      const dialog = await view.findByTestId("factory-stage-preview-modal")
      if (stage === "plan") {
        expect(text(dialog)).toContain("Review the Plan before code starts.")
        expect(text(dialog)).toContain("API changes")
      } else if (stage === "implement") {
        expect(text(dialog)).toContain("live list")
        expect(text(dialog)).not.toContain("How to try it")
      } else {
        expect(text(dialog)).toContain("How to try it")
        expect(text(dialog)).toContain("Release note")
        expect(text(dialog)).not.toContain("Slices")
        expect(text(dialog)).not.toContain("Done means")
      }
      rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Done" }))
      await rtl.waitFor(() => expect(view.queryByTestId("factory-stage-preview-modal")).toBeNull())
    }
  })
})

describe("a page for Standard", () => {
  test("starts from Standard's sections, is used once saved, and can be removed", async () => {
    const { view, area, save } = await studio("ql/standard")
    const row = async () => (await view.findAllByTestId("standard-page-row"))[0] as HTMLElement
    expect(text(await row())).toContain("The agent chooses the sections.")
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
    await rtl.waitFor(async () =>
      expect(text(await row())).toContain("The agent chooses the sections."),
    )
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
    expect(text(await view.findByRole("alert"))).toContain(`${plan.file} changed on disk.`)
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
