// The Studio's pages: a factory's own, one given to Standard, a text that changed on disk, and the
// line that names a new page in factory.yaml.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { parse } from "yaml"
import type { FactoryBrowserApi, FactoryDraftPayload } from "../../src/factory-contracts.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { FactoryPage } = await import("../../src/ui/factory/FactoryPage.tsx")
const { addStagePageInYaml } = await import("../../src/ui/factory/stage-page-yaml.ts")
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

/** The page of the open stage, unfolded to its sections. */
async function sections(view: ReturnType<typeof rtl.render>) {
  const row = await view.findByRole("button", { name: /^Page.*section/ })
  if (row.getAttribute("aria-expanded") === "false") rtl.fireEvent.click(row)
  return row.closest(".fac-pan-fold") as HTMLElement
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
    const list = await sections(view)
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
    const list = await sections(view)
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
    click("Reset")
    expect((await area()).value).not.toContain("API changes")
    click("Undo")
    expect((await area()).value).toContain("API changes")
  })

  test("a settled topic keeps its switch and stays out of the factory's own sections", async () => {
    const { view, open, area } = await studio("acme-delivery")
    await open("plan")
    const list = await sections(view)
    rtl.fireEvent.click(rtl.within(list).getByRole("button", { name: "Edit page" }))
    const editor = rtl.within(await view.findByTestId("factory-page-editor"))
    const titles = () =>
      editor.getAllByLabelText(/^Title \d+$/).map((el) => (el as HTMLInputElement).value)
    const before = titles()
    const group = editor.getByRole("radiogroup", { name: "Screens and output" })
    rtl.fireEvent.click(rtl.within(group).getByRole("radio", { name: "Always" }))
    expect(titles()).toEqual(before)
    rtl.fireEvent.click(editor.getByRole("button", { name: `Move ${before[1]} up` }))
    expect(titles().slice(0, 2)).toEqual([before[1] ?? "", before[0] ?? ""])
    expect((await area()).value).toContain("## Screens and output\n")
  })

  test("only the sections that move are editable on Implement", async () => {
    const { view, open, area } = await studio("acme-delivery")
    await open("implement")
    const list = await sections(view)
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
})

describe("a page for Standard", () => {
  test("starts with every topic on Auto, is used once one is settled, and can be removed", async () => {
    const { view, open, area, save } = await studio("ql/standard")
    await open("plan")
    await choose(view, /^A page for platform/)
    const topic = (name: string, choice: string) =>
      rtl.fireEvent.click(
        rtl.within(view.getByRole("radiogroup", { name })).getByRole("radio", { name: choice }),
      )
    await view.findByTestId("factory-page-editor")
    expect((view.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
    expect(view.queryByRole("alert")).toBeNull()
    topic("How the parts connect", "Always")
    topic("Release and way back", "Leave out")
    topic("Data and interfaces", "Always")
    topic("Data and interfaces", "Auto")
    expect((await area()).value).toBe(
      "# Plan\n\n## How the parts connect\n\nA diagram of the parts this touches, with what is new or changed marked.\n\n## Release and way back (leave out)\n\nThe order of the steps, what has to be there first, how to go back and what to watch.\n",
    )
    save()
    await rtl.waitFor(() =>
      expect(text(view.getByTestId("factory-page-editor"))).not.toContain("Unsaved"),
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Back to Blueprint" }))
    const held = await sections(view)
    expect(text(held)).toContain("A page for platform, 2 sections")
    expect(text(held)).toContain("Release and way backleft out")
    // The person's own page stays within reach beside the one in use.
    rtl.fireEvent.click(rtl.within(held).getByRole("button", { name: "Another page" }))
    expect(await view.findByRole("menuitem", { name: /^My page/ })).toBeTruthy()
    rtl.fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    rtl.fireEvent.click(rtl.within(held).getByRole("button", { name: "Remove page" }))
    await view.findByRole("button", { name: "Page of Plan: the agent chooses" })
  })

  test("the menu names the repository and says the page is written to it for Git", async () => {
    const { view, open } = await studio("ql/standard")
    await open("plan")
    rtl.fireEvent.click(await view.findByRole("button", { name: /^Page of Plan/ }))
    const item = await view.findByRole("menuitem", { name: /^A page for platform/ })
    expect(text(item)).toContain("to commit in Git")
  })

  const plan = {
    surface: "plan",
    place: "repository",
    file: ".qualitylayer/pages/plan.md",
    text: "# Plan\n\n## Theirs\n",
    digest: "two",
  } as const
  /** Another place from the Page row's menu. */
  async function choose(view: Awaited<ReturnType<typeof studio>>["view"], item: RegExp) {
    rtl.fireEvent.click(await view.findByRole("button", { name: /^Page of Plan/ }))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: item }))
  }
  const press = async (view: Awaited<ReturnType<typeof studio>>["view"], name: string) =>
    rtl.fireEvent.click(rtl.within(await sections(view)).getByRole("button", { name }))

  test("an unsaved new page still expects no file after reopening and typing", async () => {
    const first = await studio("ql/standard", {
      sharedPages: async () => [{ ...plan, text: null, digest: null }],
    })
    await first.open("plan")
    await choose(first.view, /^A page for platform/)
    rtl.fireEvent.change(await first.area(), { target: { value: "# Plan\n\n## Mine\n" } })
    first.view.unmount()
    const writes: (string | null)[] = []
    const { view, open, area, save } = await studio("ql/standard", {
      sharedPages: async () => [plan],
      writeSharedPage: async (_, write) => {
        writes.push(write.expectedDigest)
        return { conflict: true, page: plan }
      },
    })
    await open("plan")
    await press(view, "Edit, not saved yet")
    expect((await area()).value).toContain("Mine")
    rtl.fireEvent.change(await area(), { target: { value: "# Plan\n\n## Mine again\n" } })
    save()
    await view.findByTestId("factory-page-notice")
    expect(writes).toEqual([null])
  })

  test("a conflicting removal reports the file and refreshes it for a new decision", async () => {
    let digest = "one"
    const writes: (string | null)[] = []
    const { view, open } = await studio("ql/standard", {
      sharedPages: async () => [{ ...plan, digest }],
      writeSharedPage: async (_, write) => {
        writes.push(write.expectedDigest)
        digest = plan.digest
        return { conflict: true, page: plan }
      },
    })
    await open("plan")
    await press(view, "Remove page")
    expect(text(await view.findByRole("alert"))).toContain(`${plan.file} changed on disk.`)
    await press(view, "Remove page")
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
    await press(view, "Edit page")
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

describe("a page edited while it is being saved", () => {
  const start = "# Plan\n\n## Ours\n"
  /** Standard's Plan page in a repository, in the editor; each write waits until it is let go. */
  async function saving({ refuses = false } = {}) {
    const file = {
      surface: "plan",
      place: "repository",
      file: ".qualitylayer/pages/plan.md",
    } as const
    const disk = { text: start, digest: "one" }
    const expected: (string | null)[] = []
    let answer = () => {}
    const { view, open, area, save } = await studio("ql/standard", {
      sharedPages: async () => [{ ...file, ...disk }],
      writeSharedPage: async (_scope, write) => {
        expected.push(write.expectedDigest)
        await new Promise<void>((go) => {
          answer = go
        })
        if (refuses) throw new Error("The disk is full.")
        Object.assign(disk, { text: write.text ?? "", digest: `after-${expected.length}` })
        return { saved: true }
      },
    })
    await open("plan")
    rtl.fireEvent.click(rtl.within(await sections(view)).getByRole("button", { name: "Edit page" }))
    const type = async (value: string) => rtl.fireEvent.change(await area(), { target: { value } })
    const letGo = () => rtl.act(async () => answer())
    const saveAgain = (digests: string[]) =>
      rtl.waitFor(() => {
        save()
        expect(expected).toEqual(digests)
      })
    return { view, area, type, saveAgain, letGo, disk }
  }

  test("newer words stay unsaved on top of the saved page", async () => {
    const { area, type, saveAgain, letGo, disk } = await saving()
    await type("# Plan\n\n## First\n")
    await saveAgain(["one"])
    await type("# Plan\n\n## Second\n")
    await letGo()
    await rtl.waitFor(() => expect(disk.text).toContain("First"))
    expect((await area()).value).toContain("Second")
    await saveAgain(["one", "after-1"])
    await letGo()
    expect(disk.text).toContain("Second")
  })

  test("the old words typed again are kept, unsaved, once the save lands", async () => {
    const { view, area, type, saveAgain, letGo, disk } = await saving()
    await type("# Plan\n\n## Unwanted\n")
    await saveAgain(["one"])
    await type(start)
    await letGo()
    await rtl.waitFor(() => expect(disk.text).toContain("Unwanted"))
    expect((await area()).value).toBe(start)
    await rtl.waitFor(() =>
      expect(text(view.getByTestId("factory-page-editor"))).toContain("Unsaved"),
    )
    await saveAgain(["one", "after-1"])
    await letGo()
    expect(disk.text).toBe(start)
  })

  test("the old words typed again leave nothing unsaved when the save is refused", async () => {
    const { view, area, type, saveAgain, letGo } = await saving({ refuses: true })
    await type("# Plan\n\n## Unwanted\n")
    await saveAgain(["one"])
    await type(start)
    await letGo()
    await view.findByText("The disk is full.")
    expect((await area()).value).toBe(start)
    expect(localStorage.getItem("qualitylayer-factory-drafts")).toBe("{}")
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
