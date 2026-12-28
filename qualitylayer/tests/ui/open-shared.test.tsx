// Open shared: a link or an HTML file somebody sent is read first and said in plain words; only then does
// it start a task through New task, or become an artifact, of its own or over the copy that is here.

import { afterAll, afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import type { KnownShare, SharePreview, ShareReason } from "../../src/core/share/types.ts"
import type { OpenSharedProps } from "../../src/ui/open-shared/OpenSharedDialog.tsx"
import type { OpenSharedApi } from "../../src/ui/open-shared/use-reading.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { pickField } from "../helpers/fieldSelect.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { OpenSharedDialog } = await import("../../src/ui/open-shared/OpenSharedDialog.tsx")
const { takers } = await import("../../src/ui/open-shared/purpose.ts")
const { openSharedApi } = await import("../../src/ui/api-share.ts")
const { ApiError } = await import("../../src/ui/http.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const LINK = "https://quiet-harbour-1a2b3c4.shipstatic.com/"
const HTML = new File(["<p>shared</p>"], "checkout.html", { type: "text/html" })
const PLAN_FILE = new File(["<p>plan</p>"], "shared-plan.html", { type: "text/html" })
const PLAN: SharePreview = {
  ticket: "t1",
  kind: "plan",
  type: "feature",
  title: "Delivery notes on the invoice",
  purpose: "",
  round: 2,
  sharedAt: Date.UTC(2026, 11, 24, 12),
  bytes: 1000,
  contents: {
    pages: ["Delivery notes"],
    files: 1,
    designs: ["invoice.html"],
    variations: 0,
    notes: 0,
    comments: 1,
  },
  omitted: [],
  comments: [{ remark: "On the reminder too?", section: "What changes" }],
  ways: ["plan", "page"],
  known: [],
}
const DESIGN_FILE = new File(["<p>design</p>"], "shared-design.html", { type: "text/html" })
const PAGE: SharePreview = {
  ...PLAN,
  ...{ kind: "artifact", ways: ["page"], round: 3 },
  contents: { ...PLAN.contents, designs: [], pages: ["One", "Two"], variations: 2 },
}
const HERE = {
  kind: "artifact",
  project: "two",
  projectName: "Website",
  title: "Delivery notes",
  file: "delivery.html",
  round: 2,
  relation: "newer",
  changedHere: false,
  earlier: "history",
} satisfies KnownShare
const refused = (reason: ShareReason, message: string) =>
  new ApiError(message, 422, "share_refused", undefined, { reason })

function open(props: Partial<OpenSharedProps> = {}, api: Partial<OpenSharedApi> = {}) {
  const calls = {
    lookAtLink: mock(api.lookAtLink ?? (async () => PLAN)),
    lookAtFile: mock(api.lookAtFile ?? (async () => PLAN)),
    open: mock(
      api.open ??
        (async () => ({
          ...{ kind: "artifact" as const, project: "one", name: "a", file: "a.html" },
          ...{ title: "A", replaced: false },
        })),
    ),
    pageFile: mock(api.pageFile ?? (async () => PLAN_FILE)),
  }
  const onStart = mock((..._given: Parameters<OpenSharedProps["onStart"]>) => {})
  const onOpened = mock((..._given: Parameters<OpenSharedProps["onOpened"]>) => {})
  const onClose = mock(() => {})
  rtl.render(
    <OpenSharedDialog
      projects={[
        { id: "one", name: "Shop", paths: ["/r/one"], lastSeen: 2 },
        { id: "two", name: "Website", paths: ["/r/two"], lastSeen: 1 },
      ]}
      project="one"
      canChoose={false}
      anchor={{ current: null }}
      {...{ api: { ...openSharedApi, ...calls }, onStart, onOpened, onClose }}
      {...props}
    />,
  )
  return { view: rtl.within(document.body), ...calls, onStart, onOpened, onClose }
}

const paste = ({ view }: ReturnType<typeof open>, text: string) =>
  rtl.fireEvent.change(view.getByRole("textbox", { name: "Link" }), { target: { value: text } })

const choose = async ({ view }: ReturnType<typeof open>, name: RegExp) =>
  rtl.fireEvent.click(await view.findByRole("radio", { name }))

describe("what it is", () => {
  test("a link is read once the typing pauses, and what it holds is said", async () => {
    let answer: () => void = () => {}
    const waits = new Promise<SharePreview>((done) => {
      answer = () => done(PLAN)
    })
    const shared = open({}, { lookAtLink: () => waits })
    paste(shared, LINK)
    expect(await shared.view.findByTestId("shared-reading")).toBeTruthy()
    answer()
    const facts = await shared.view.findByTestId("shared-facts")
    for (const words of [
      "Delivery notes on the invoice",
      "Plan, version 2",
      "The Plan page, its text and 1 design",
      "Shared 24 December",
      "1 open comment",
      "On the reminder too?",
    ])
      expect(facts.textContent).toContain(words)
    expect(shared.lookAtLink.mock.calls[0]?.slice(0, 2)).toEqual([LINK, undefined])
  })

  test("the link and its password as Share copies them need no second step", async () => {
    const shared = open()
    rtl.fireEvent.paste(shared.view.getByRole("textbox", { name: "Link" }), {
      clipboardData: { getData: () => `${LINK}\nPassword: harbour-moon` },
    })
    await shared.view.findByTestId("shared-facts")
    expect(shared.lookAtLink.mock.calls[0]?.slice(0, 2)).toEqual([LINK, "harbour-moon"])
    expect((shared.view.getByRole("textbox", { name: "Link" }) as HTMLInputElement).value).toBe(
      LINK,
    )
  })

  test("a chosen file is read, and stays when the field is empty", async () => {
    const shared = open()
    rtl.fireEvent.change(shared.view.getByTestId("shared-file"), { target: { files: [HTML] } })
    await shared.view.findByTestId("shared-facts")
    expect(shared.lookAtFile.mock.calls[0]?.[0]).toBe(HTML)
    expect(shared.view.getByRole("textbox", { name: "Link" }).getAttribute("placeholder")).toBe(
      "checkout.html",
    )
  })

  test("a file can be dropped on the dialog, and one dropped on the page behind is read at once", async () => {
    const shared = open()
    const dialog = shared.view.getByTestId("open-shared")
    const dataTransfer = { types: ["Files"], files: [HTML] }
    rtl.fireEvent.dragOver(dialog, { dataTransfer })
    expect(dialog.hasAttribute("data-drop")).toBe(true)
    rtl.fireEvent.drop(dialog, { dataTransfer })
    await shared.view.findByTestId("shared-facts")
    expect(dialog.hasAttribute("data-drop")).toBe(false)
    rtl.cleanup()
    const dropped = open({ start: { file: HTML } })
    await dropped.view.findByTestId("shared-facts")
    expect(dropped.lookAtFile).toHaveBeenCalledTimes(1)
  })

  test("the page itself can be seen before anything is written", async () => {
    const page = spyOn(openSharedApi, "page").mockResolvedValue("<p>the page</p>")
    const shared = open()
    paste(shared, LINK)
    rtl.fireEvent.click(await shared.view.findByRole("button", { name: "See the page" }))
    await rtl.waitFor(() => expect(page).toHaveBeenCalledWith("t1"))
    page.mockRestore()
    await rtl.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull())
    expect(shared.open).not.toHaveBeenCalled()
  })

  test("what is not in the page is named without saying who kept it out, the rest counted", async () => {
    const names = ["CLAUDE.md", "docs/AGENTS.md", ".claude/settings.json", ".cursor/rules/a.mdc"]
    const omitted = [...names, "GEMINI.md", "two films"]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, omitted }) })
    paste(shared, LINK)
    const line = (await shared.view.findByTestId("shared-facts")).querySelector("[title*=GEMINI]")
    expect(line?.textContent).toBe(`Not included: ${names.join(", ")} and 2 more`)
  })

  test("a plain page says that its source did not come along", async () => {
    const plain = { ...PAGE, kind: "page" as const, round: null, sharedAt: null }
    const shared = open({}, { lookAtLink: async () => plain })
    paste(shared, LINK)
    const facts = await shared.view.findByTestId("shared-facts")
    expect(facts.textContent).toContain("Plain page")
    expect(facts.textContent).toContain("One page, without its source")
  })
})

describe("what can go wrong", () => {
  test("the password is asked for, and a wrong one is said beside it", async () => {
    const shared = open(
      {},
      {
        lookAtLink: async (_link, password) => {
          if (password === undefined) throw refused("password", "This page asks for a password.")
          if (password !== "harbour-moon") throw refused("wrong_password", "Wrong.")
          return PLAN
        },
      },
    )
    paste(shared, LINK)
    const field = () => shared.view.findByLabelText("Password")
    rtl.fireEvent.change(await field(), { target: { value: "nope-nope" } })
    rtl.fireEvent.keyDown(await field(), { key: "Enter" })
    expect((await shared.view.findByRole("alert")).textContent).toContain(
      "That is not the password",
    )
    expect(((await field()) as HTMLInputElement).value).toBe("nope-nope")
    expect(((await field()) as HTMLInputElement).type).toBe("password")
    const show = shared.view.getByRole("button", { name: "Show password" })
    rtl.fireEvent.click(show)
    expect(show.getAttribute("aria-pressed")).toBe("true")
    expect(((await field()) as HTMLInputElement).type).toBe("text")
    rtl.fireEvent.change(await field(), { target: { value: "harbour-moon" } })
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Unlock" }))
    await shared.view.findByTestId("shared-facts")
  })

  for (const [reason, message, again] of [
    ["ended", "This link has ended. Ask for a new one.", false],
    ["damaged", "This page is damaged.", false],
    ["newer", "Update QualityLayer to open this page.", false],
    ["offline", "ShipStatic did not answer.", true],
    ["busy", "ShipStatic asks to wait. Try again in 3 minutes.", true],
  ] as const)
    test(`${reason}: the reason is said${again ? ", and it can be tried again" : ""}`, async () => {
      let first = true
      const shared = open(
        {},
        {
          lookAtLink: async () => {
            if (!first) return PLAN
            first = false
            throw refused(reason, message)
          },
        },
      )
      paste(shared, LINK)
      const problem = await shared.view.findByTestId("shared-problem")
      expect(problem.textContent).toContain(message)
      const retry = shared.view.queryByRole("button", { name: "Try again" })
      expect(retry !== null).toBe(again)
      if (retry === null) return
      rtl.fireEvent.click(retry)
      await shared.view.findByTestId("shared-facts")
    })

  test("a text that is no ShipStatic link is told so, and nothing is asked", async () => {
    const shared = open()
    paste(shared, "https://example.com/page")
    const problem = await shared.view.findByTestId("shared-problem", {}, { timeout: 2000 })
    expect(problem.textContent).toContain("not a ShipStatic link")
    expect(shared.lookAtLink).not.toHaveBeenCalled()
  })
})

describe("where it goes", () => {
  test("a plan goes on in New task, with its file and the project", async () => {
    const shared = open()
    paste(shared, LINK)
    const start = await shared.view.findByRole("radio", { name: /Start from this plan/ })
    expect((start as HTMLInputElement).checked).toBe(true)
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Continue in New task" }))
    await rtl.waitFor(() => expect(shared.onStart).toHaveBeenCalledTimes(1))
    const [plan, target] = shared.onStart.mock.calls[0] ?? []
    expect(plan).toEqual({ file: PLAN_FILE, preview: PLAN, source: { link: LINK } })
    expect(target?.project.id).toBe("one")
    expect(shared.open).not.toHaveBeenCalled()
  })

  test("a plan can be kept as an artifact instead", async () => {
    const shared = open()
    paste(shared, LINK)
    await choose(shared, /Keep as an artifact/)
    rtl.fireEvent.click(await shared.view.findByRole("button", { name: "Save as artifact" }))
    await rtl.waitFor(() => expect(shared.onOpened).toHaveBeenCalledTimes(1))
    expect(shared.open).toHaveBeenCalledWith({ ticket: "t1", project: "one", as: "page" })
  })

  test("a copy that is here takes the new version by default, in the project it is in", async () => {
    const known = { ...PAGE, known: [HERE] }
    const shared = open({}, { lookAtLink: async () => known })
    paste(shared, LINK)
    const versions = await shared.view.findByTestId("shared-version")
    expect(versions.textContent).toContain(
      "Version 3 replaces version 2. Version 2 is kept in History.",
    )
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Save as new version" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open).toHaveBeenCalledWith({
      ...{ ticket: "t1", project: "two", as: "page" },
      over: { artifact: "delivery.html" },
    })
  })

  test("a separate copy leaves the one that is here alone", async () => {
    const known = { ...PAGE, known: [HERE] }
    const shared = open({}, { lookAtLink: async () => known })
    paste(shared, LINK)
    rtl.fireEvent.click(await shared.view.findByRole("radio", { name: "Separate copy" }))
    expect(shared.view.getByTestId("shared-version").textContent).toContain("It stays as it is.")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Save as artifact" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({ ticket: "t1", project: "two", as: "page" })
  })

  test("an older version never goes over a newer one on its own", async () => {
    const known: KnownShare[] = [{ ...HERE, round: 4, relation: "older", changedHere: true }]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, known }) })
    paste(shared, LINK)
    const versions = await shared.view.findByTestId("shared-version")
    expect(versions.textContent).toContain("Version 4 is here, newer than this one, changed since.")
    const copy = shared.view.getByRole("radio", { name: "Separate copy" })
    expect(copy.getAttribute("aria-checked")).toBe("true")
  })

  test("a page History cannot hold is kept beside the new one, and that is said first", async () => {
    const known: KnownShare[] = [{ ...HERE, earlier: "copy" }]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, known }) })
    paste(shared, LINK)
    expect((await shared.view.findByTestId("shared-version")).textContent).toContain(
      "Version 2 is kept as an artifact beside it.",
    )
  })

  test("a copy that keeps its folder is not called replaced", async () => {
    const stays = { ...HERE, file: "docs/artifacts/tests/index.html", earlier: "stays" as const }
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, known: [stays] }) })
    paste(shared, LINK)
    const versions = await shared.view.findByTestId("shared-version")
    expect(versions.textContent).toContain(
      "Version 2 stays in “tests”. Version 3 gets a folder of its own.",
    )
    expect(versions.textContent).not.toContain("replaces")
  })

  test("in a task as well, also where the copy was changed", async () => {
    const known: KnownShare[] = [
      {
        ...{ ...HERE, file: "artifacts/my-tests/home.html", earlier: "stays", changedHere: true },
        ...{ task: "two~cards", taskTitle: "Cards" },
      },
    ]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, design: true, known }) })
    paste(shared, LINK)
    await choose(shared, /Update its task/)
    expect(shared.view.getByTestId("open-shared").textContent).toContain(
      "Your changed version 2 stays in “my-tests”. Version 3 gets a folder of its own.",
    )
  })

  test("the task that plans it takes the next version of its plan", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const known: KnownShare[] = [{ ...rest, kind: "task", task: "t~two", replace: true }]
    const shared = open({}, { lookAtLink: async () => ({ ...PLAN, known }) })
    paste(shared, LINK)
    rtl.fireEvent.click(await shared.view.findByRole("button", { name: "Update the task" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({
      ...{ ticket: "t1", project: "two", as: "plan" },
      over: { plan: "t~two" },
    })
    expect(shared.onStart).not.toHaveBeenCalled()
  })

  test("a Plan that came back goes into the task it was shared from, or stays beside it", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const mine = { ...rest, kind: "task" as const, task: "t~two", replace: true, page: "plan" }
    const known: KnownShare[] = [{ ...mine, changedHere: true }]
    const shared = open({}, { lookAtLink: async () => ({ ...PLAN, known }) })
    paste(shared, LINK)
    // What they changed here is said first, and nothing replaces it unless they choose so.
    const stands = await shared.view.findByTestId("shared-stands")
    expect(stands.textContent).toContain("You changed it in “Delivery notes” (Website) since.")
    const another = shared.view.getByRole("radio", { name: /Start another task/ })
    expect((another as HTMLInputElement).checked).toBe(true)
    expect(stands.compareDocumentPosition(another)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    await choose(shared, /Update its task/)
    const dialog = shared.view.getByTestId("open-shared")
    expect(dialog.textContent).toContain(
      "Version 2 is here, and you changed it since. Your page is kept in History.",
    )
    expect(dialog.textContent).toContain("Its agent updates the Plan. You approve it.")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Update the task" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({
      ...{ ticket: "t1", project: "two", as: "plan" },
      over: { page: "plan", task: "t~two" },
    })
  })

  test("a result that came back goes into its task, and nothing is approved by it", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const mine = { ...rest, kind: "task" as const, task: "t~two", replace: true, page: "verify" }
    const result = { ...PAGE, kind: "verify" as const, known: [HERE, mine] }
    const shared = open({}, { lookAtLink: async () => result })
    paste(shared, LINK)
    await shared.view.findByRole("radio", { name: /Update its task/ })
    expect(shared.view.getByTestId("open-shared").textContent).toContain("Nothing is approved.")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Update the task" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toMatchObject({
      ...{ as: "page", over: { page: "verify", task: "t~two" } },
    })
  })

  test("a task that takes no other version is named, and this one starts a task of its own", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const why = "That Plan is approved already."
    const known: KnownShare[] = [{ ...rest, kind: "task", task: "t~two", replace: false, why }]
    const shared = open({}, { lookAtLink: async () => ({ ...PLAN, known }) })
    paste(shared, LINK)
    expect((await shared.view.findByTestId("shared-stands")).textContent).toBe(
      "Version 2 is here, in “Delivery notes” (Website). That Plan is approved already.",
    )
    expect(shared.view.queryByRole("radio", { name: /Update its task/ })).toBeNull()
    expect(shared.view.getByRole("radio", { name: /Start from this plan/ })).toBeTruthy()
  })

  test("a design starts a task by default, with its page and where it goes", async () => {
    const design = { ...PAGE, design: true as const }
    const shared = open({}, { lookAtLink: async () => design, pageFile: async () => DESIGN_FILE })
    paste(shared, LINK)
    const start = await shared.view.findByRole("radio", { name: /Start a task/ })
    expect((start as HTMLInputElement).checked).toBe(true)
    expect(shared.view.getByTestId("shared-facts").textContent).toContain("Design, version 3")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Continue in New task" }))
    await rtl.waitFor(() => expect(shared.onStart).toHaveBeenCalledTimes(1))
    expect(shared.pageFile).toHaveBeenCalledWith("t1", "shared-design.html")
    expect(shared.onStart.mock.calls[0]?.[0].file).toBe(DESIGN_FILE)
  })

  test("a design goes back into the task it came from, or the one of two that is chosen", async () => {
    const mine = { ...HERE, task: "two~cards", taskTitle: "Pay with a card" }
    const other = { ...mine, project: "one", projectName: "Shop", task: "one~form" }
    const known: KnownShare[] = [mine, { ...other, taskTitle: "Card form", file: "form.html" }]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, design: true, known }) })
    paste(shared, LINK)
    // The task of the project it was opened in stands first.
    const update = await shared.view.findByRole("radio", { name: /Update its task/ })
    expect(update.closest("label")?.textContent).toContain("“Card form” in Shop")
    rtl.fireEvent.click(shared.view.getByRole("combobox", { name: "Task" }))
    chooseOption(rtl, await shared.view.findByRole("option", { name: /Pay with a card/ }))
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Update the task" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({
      ...{ ticket: "t1", project: "two", as: "page" },
      over: { artifact: "delivery.html", task: "two~cards" },
    })
  })

  for (const relation of ["older", "same"] as const)
    test(`${relation} than the task's own: updating it is never chosen first`, async () => {
      const known: KnownShare[] = [{ ...HERE, relation, task: "two~cards", taskTitle: "Cards" }]
      const shared = open({}, { lookAtLink: async () => ({ ...PAGE, design: true, known }) })
      paste(shared, LINK)
      expect((await shared.view.findByTestId("shared-stands")).textContent).toContain("“Cards”")
      const update = shared.view.queryByRole("radio", { name: /Update its task/ })
      expect((update as HTMLInputElement | null)?.checked ?? false).toBe(false)
    })

  test("the task New task named is the one that is updated, whichever project is open", async () => {
    const mine = { ...HERE, task: "two~cards", taskTitle: "Pay with a card" }
    const other = { ...HERE, project: "one", projectName: "Shop", file: "form.html" }
    // The same task has the page twice: the copy that was named counts, not only its task.
    const known: KnownShare[] = [
      { ...mine, file: "first.html" },
      mine,
      { ...other, task: "one~form", taskTitle: "Card form" },
    ]
    const preview: SharePreview = { ...PAGE, design: true, known }
    const named = takers(preview).find(({ copy }) => "file" in copy && copy.file === HERE.file)
    const shared = open({
      start: {
        page: { file: DESIGN_FILE, preview, source: { link: LINK } },
        purpose: "update",
        ...(named ? { task: named.id } : {}),
      },
    })
    const update = await shared.view.findByRole("radio", { name: /Update its task/ })
    expect(update.closest("label")?.textContent).toContain("“Pay with a card” in Website")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Update the task" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({
      ...{ ticket: "t1", project: "two", as: "page" },
      over: { artifact: HERE.file, task: "two~cards" },
    })
  })

  test("a chosen new version counts for that copy alone: another project starts with its own default", async () => {
    const known: KnownShare[] = [
      { ...HERE, project: "one", projectName: "Shop" },
      { ...HERE, changedHere: true },
    ]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, known }) })
    paste(shared, LINK)
    const version = (name: RegExp | string) => shared.view.getByRole("radio", { name })
    await shared.view.findByTestId("shared-version")
    rtl.fireEvent.click(version("Separate copy"))
    rtl.fireEvent.click(version(/New version of/))
    await pickField(rtl, "Project", /Website/)
    expect(version("Separate copy").getAttribute("aria-checked")).toBe("true")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Save as artifact" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({ ticket: "t1", project: "two", as: "page" })
  })

  test("coming back from New task, the page is there without reading its link again", async () => {
    const page = { file: DESIGN_FILE, preview: { ...PAGE, design: true as const } }
    const shared = open({
      start: { page: { ...page, source: { link: LINK } }, purpose: "start" },
    })
    await shared.view.findByTestId("shared-facts")
    expect((shared.view.getByRole("textbox", { name: "Link" }) as HTMLInputElement).value).toBe(
      LINK,
    )
    expect(shared.lookAtLink).not.toHaveBeenCalled()
  })

  test("opening that fails is said, and can be done again", async () => {
    let first = true
    const shared = open(
      {},
      {
        open: async () => {
          if (first) {
            first = false
            throw refused("refused", "The page here changed a moment ago. Read it again.")
          }
          return {
            ...{ kind: "artifact" as const, project: "one", name: "a", file: "a.html" },
            ...{ title: "A", replaced: false },
          }
        },
      },
    )
    paste(shared, LINK)
    await choose(shared, /Keep as an artifact/)
    const save = await shared.view.findByRole("button", { name: "Save as artifact" })
    rtl.fireEvent.click(save)
    expect((await shared.view.findByRole("alert")).textContent).toContain("changed a moment ago")
    rtl.fireEvent.click(save)
    await rtl.waitFor(() => expect(shared.onOpened).toHaveBeenCalledTimes(1))
  })

  test("without a project it says to choose one, and waits", async () => {
    const shared = open({ projects: [], project: undefined })
    paste(shared, LINK)
    await choose(shared, /Keep as an artifact/)
    expect(await shared.view.findByText("Choose the project it goes to.")).toBeTruthy()
    const save = shared.view.getByRole("button", { name: "Save as artifact" })
    expect(save.getAttribute("aria-disabled")).toBe("true")
    rtl.fireEvent.click(save)
    expect(shared.open).not.toHaveBeenCalled()
  })
})
